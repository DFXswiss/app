// The Trezor hook against the installed Trezor Connect 10 itself (ESM, transformed by Jest; see transformIgnorePatterns
// in package.json), not a stand-in: the shape of a failed call and the error codes the hook decides a cancel by come
// from the package. Nothing leaves the test: Suite Web is the target and the browser refuses to open its popup.

// the real Trezor Connect, which needs the encoders jsdom does not provide
jest.mock('@trezor/connect-web', () => {
  const { TextDecoder, TextEncoder } = jest.requireActual('util');
  Object.assign(global, { TextDecoder, TextEncoder });
  return jest.requireActual('@trezor/connect-web');
});

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({ get: () => undefined, put: () => undefined }),
}));

jest.mock('../contexts/wallet.context', () => ({
  WalletType: { TREZOR_BTC: 'TrezorBtc', TREZOR_ETH: 'TrezorEth' },
}));

import { renderHook } from '@testing-library/react';
import TrezorConnect, { ERRORS } from '@trezor/connect-web';
import { BitcoinAddressType } from '../config/key-path';
import { WalletType } from '../contexts/wallet.context';
import { isUserCancel, useTrezor } from '../hooks/wallets/trezor.hook';

const manifest = { appName: 'DFX Services', email: 'support@dfx.swiss', appUrl: 'http://localhost' };

describe('Trezor Connect 10', () => {
  it('answers a failed call with an error and no payload, which the hook shows as an error', async () => {
    const open = jest.spyOn(window, 'open').mockReturnValue(null);

    try {
      await TrezorConnect.init({ manifest, coreMode: 'suite-web' });

      const result = await TrezorConnect.getAddress({ path: "m/84'/0'/0'/0/0", showOnTrezor: false });
      expect(result).toEqual({ success: false, error: { message: 'popup-blocked', code: 'Handshake_Error' } });
      expect(result).not.toHaveProperty('payload');

      const { result: hook } = renderHook(() => useTrezor());
      await expect(hook.current.connect(WalletType.TREZOR_BTC, BitcoinAddressType.NATIVE_SEGWIT)).rejects.toThrow(
        'Trezor not connected: popup-blocked',
      );
      expect(open).toHaveBeenCalledWith('about:blank', '_blank');
    } finally {
      TrezorConnect.dispose();
      open.mockRestore();
    }
  });

  it('names a closed popup or Suite, a refused permission and a cancel with the codes the hook treats as a cancel', () => {
    for (const code of ['Method_Interrupted', 'Method_PermissionsNotGranted', 'Method_Cancel'] as const) {
      const error = ERRORS.serializeError(ERRORS.TypedError(code));

      expect({ code, cancel: isUserCancel(error) }).toEqual({ code, cancel: true });
    }
    expect(ERRORS.TypedError('Method_Interrupted').message).toBe('Popup closed');
    expect(isUserCancel(ERRORS.serializeError(ERRORS.TypedError('Browser_LocalNetworkPermissionMissing')))).toBe(false);
  });
});
