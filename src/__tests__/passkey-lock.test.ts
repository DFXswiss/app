const mockClearChartCache = jest.fn();
jest.mock('../components/home/wallet/passkey-chart', () => ({
  clearChartCache: () => mockClearChartCache(),
}));

import { lastUnshownErrorCode, passkeyErrorMessage } from '../components/home/wallet/passkey-error-text';
import { lockOpenPasskey } from '../components/home/wallet/passkey-lock';
import { getOpenPasskey, setOpenPasskey, type OpenPasskey } from '../components/home/wallet/passkey-session';

describe('lockOpenPasskey', () => {
  beforeEach(() => {
    mockClearChartCache.mockClear();
    setOpenPasskey(undefined);
  });

  it('wipes the key ring, closes the session and drops the cached chart', () => {
    const wipe = jest.fn();
    setOpenPasskey({
      token: 'token',
      bitcoinNetwork: 'regtest',
      keys: { wipe } as unknown as NonNullable<OpenPasskey['keys']>,
    });

    lockOpenPasskey();

    expect(wipe).toHaveBeenCalledTimes(1);
    expect(getOpenPasskey()).toBeUndefined();
    expect(mockClearChartCache).toHaveBeenCalledTimes(1);
  });

  it('drops the data key of a password wallet with its key ring', () => {
    const wipe = jest.fn();
    const lock = jest.fn();
    setOpenPasskey({
      token: 'token',
      accountId: 'account-1',
      bitcoinNetwork: 'regtest',
      keys: { wipe } as unknown as NonNullable<OpenPasskey['keys']>,
      password: { lock } as unknown as NonNullable<OpenPasskey['password']>,
    });

    lockOpenPasskey();

    expect(wipe).toHaveBeenCalledTimes(1);
    expect(lock).toHaveBeenCalledTimes(1);
    expect(getOpenPasskey()).toBeUndefined();
  });

  it('closes a session without a key ring and does nothing harmful when none is open', () => {
    setOpenPasskey({ token: 'token', bitcoinNetwork: 'regtest' });
    lockOpenPasskey();
    expect(getOpenPasskey()).toBeUndefined();

    lockOpenPasskey();
    expect(getOpenPasskey()).toBeUndefined();
    expect(mockClearChartCache).toHaveBeenCalledTimes(2);
  });

  it("forgets the code of the last error that showed the general sentence, so the next wallet's diagnostic does not carry it", () => {
    setOpenPasskey({ token: 'token', bitcoinNetwork: 'regtest' });
    // AddressConflict has no text of its own: it shows the general sentence and is kept for the next diagnostic.
    passkeyErrorMessage({ statusCode: 409, code: 'AddressConflict', message: 'AddressConflict' });
    expect(lastUnshownErrorCode()).toBe('AddressConflict');

    lockOpenPasskey();

    expect(lastUnshownErrorCode()).toBeUndefined();
  });
});
