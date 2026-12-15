import {
  PASSKEY_ERROR_CONFIRMATION_CANCELLED,
  PASSKEY_ERROR_CONFIRMATION_FAILED,
  PASSKEY_ERROR_CONFIRMATION_REQUIRED,
  passkeyErrorText,
} from '../components/home/wallet/passkey-error-text';
import {
  PASSKEY_CONFIRMATION_CANCELLED,
  PASSKEY_CONFIRMATION_FAILED,
  confirmTransactionWithPasskey,
  type TransactionGateAuth,
} from '../components/home/wallet/passkey-transaction-gate';

// The passkey gate of a transaction (switch walletPasskeyPerTransaction): wallet-api's ceremony bound to the prepared
// payment, the ceremony of this device alone while wallet-api's switch is off, and the texts of a cancelled and a
// failed ceremony, which say that nothing was sent.

const payment = {
  blockchain: 'BitcoinRegtest',
  prepare: { prepareId: 'p-1', expiresAt: 'x', psbt: 'y', txid: 't' },
} as never;
const confirmation = { challengeId: 'c', response: { id: 'AQID' } } as never;

function gateAuth(overrides: Partial<Record<keyof TransactionGateAuth, jest.Mock>> = {}) {
  return {
    confirmTransaction: overrides.confirmTransaction ?? jest.fn(async () => confirmation),
    confirmOnDevice: overrides.confirmOnDevice ?? jest.fn(async () => undefined),
  };
}

const featureOff = Object.assign(new Error('WalletFeatureDisabled'), {
  statusCode: 403,
  code: 'WalletFeatureDisabled',
});
const notAllowed = Object.assign(new Error('The operation either timed out or was not allowed.'), {
  name: 'NotAllowedError',
});

describe('confirmTransactionWithPasskey', () => {
  it('answers wallet-api’s confirmation of exactly the prepared payment', async () => {
    const auth = gateAuth();
    await expect(confirmTransactionWithPasskey(auth, payment)).resolves.toBe(confirmation);
    expect(auth.confirmTransaction).toHaveBeenCalledWith({ blockchain: 'BitcoinRegtest', prepareId: 'p-1' });
    expect(auth.confirmOnDevice).not.toHaveBeenCalled();
  });

  it('confirms on this device alone while wallet-api’s switch is off, and answers no confirmation', async () => {
    const auth = gateAuth({ confirmTransaction: jest.fn(async () => Promise.reject(featureOff)) });
    await expect(confirmTransactionWithPasskey(auth, payment)).resolves.toBeUndefined();
    expect(auth.confirmOnDevice).toHaveBeenCalledTimes(1);
  });

  it.each<[string, unknown, string]>([
    ['the cancelled ceremony', notAllowed, PASSKEY_CONFIRMATION_CANCELLED],
    ['the package’s cancelled ceremony', { code: 'ceremony-cancelled' }, PASSKEY_CONFIRMATION_CANCELLED],
    ['a timed out ceremony', { name: 'TimeoutError' }, PASSKEY_CONFIRMATION_CANCELLED],
    ['another passkey', { code: 'credential-mismatch' }, PASSKEY_CONFIRMATION_FAILED],
    ['a refused begin', { statusCode: 410, code: 'PrepareExpired' }, PASSKEY_CONFIRMATION_FAILED],
    ['no answer', new Error('network'), PASSKEY_CONFIRMATION_FAILED],
    ['nothing at all', undefined, PASSKEY_CONFIRMATION_FAILED],
  ])('fails with its own text for %s of wallet-api’s ceremony', async (_case, error, text) => {
    const auth = gateAuth({ confirmTransaction: jest.fn(async () => Promise.reject(error)) });
    await expect(confirmTransactionWithPasskey(auth, payment)).rejects.toThrow(text);
    expect(auth.confirmOnDevice).not.toHaveBeenCalled();
  });

  it.each<[string, unknown, string]>([
    ['the cancelled ceremony', notAllowed, PASSKEY_CONFIRMATION_CANCELLED],
    ['another passkey', { code: 'credential-mismatch' }, PASSKEY_CONFIRMATION_FAILED],
  ])('fails with its own text for %s of the device ceremony', async (_case, error, text) => {
    const auth = gateAuth({
      confirmTransaction: jest.fn(async () => Promise.reject(featureOff)),
      confirmOnDevice: jest.fn(async () => Promise.reject(error)),
    });
    await expect(confirmTransactionWithPasskey(auth, payment)).rejects.toThrow(text);
  });

  it('shows the gate’s texts as they are, and wallet-api’s refusals of a submit without a valid confirmation', () => {
    expect(PASSKEY_CONFIRMATION_CANCELLED).toBe(PASSKEY_ERROR_CONFIRMATION_CANCELLED);
    expect(PASSKEY_CONFIRMATION_FAILED).toBe(PASSKEY_ERROR_CONFIRMATION_FAILED);
    expect(passkeyErrorText(new Error(PASSKEY_CONFIRMATION_CANCELLED))).toBe(PASSKEY_CONFIRMATION_CANCELLED);
    expect(passkeyErrorText(new Error(PASSKEY_CONFIRMATION_FAILED))).toBe(PASSKEY_CONFIRMATION_FAILED);
    expect(passkeyErrorText({ statusCode: 403, code: 'TransactionConfirmationRequired' })).toBe(
      PASSKEY_ERROR_CONFIRMATION_REQUIRED,
    );
    expect(passkeyErrorText({ statusCode: 400, code: 'TransactionConfirmationInvalid' })).toBe(
      PASSKEY_ERROR_CONFIRMATION_FAILED,
    );
  });
});
