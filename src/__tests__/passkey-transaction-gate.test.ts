import {
  PASSKEY_ERROR_CONFIRMATION_CANCELLED,
  PASSKEY_ERROR_CONFIRMATION_FAILED,
  PASSKEY_ERROR_CONFIRMATION_NO_PASSKEY,
  PASSKEY_ERROR_CONFIRMATION_REQUIRED,
  passkeyErrorText,
} from '../components/home/wallet/passkey-error-text';
import {
  ENDED_SUPERSEDED_NOTE,
  endedNote,
  prepareEnded,
  sendFailureText,
} from '../components/home/wallet/passkey-submit';
import {
  PASSKEY_CONFIRMATION_CANCELLED,
  PASSKEY_CONFIRMATION_FAILED,
  PASSKEY_CONFIRMATION_NO_PASSKEY,
  TRANSACTION_CONFIRMATION_FEATURE,
  confirmEvmTransactionWithPasskey,
  confirmTransactionWithPasskey,
  forgetTransactionConfirmationState,
  rememberWalletConfig,
  transactionConfirmationOn,
  type TransactionGateAuth,
} from '../components/home/wallet/passkey-transaction-gate';

// The passkey gate of a transaction. Its only switch is wallet-api's feature transactionPasskeyConfirmation (features of
// GET /v1/wallet/config, an absent switch is off): on, wallet-api's ceremony bound to the prepared payment; off, no
// confirmation and nothing else. The texts of a cancelled and a failed ceremony say that nothing was sent.

// What BitcoinSend hands the gate: the prepared payment and the txid it computed from the PSBT it checked.
const payment = { blockchain: 'BitcoinRegtest' as const, prepareId: 'p-1', txid: 'ab'.repeat(32) };
const confirmation = { challengeId: 'c', response: { id: 'AQID' } } as never;
const families = { bitcoin: true, spark: false, evm: false };

function gateAuth(on: boolean | Error, confirm?: jest.Mock | null) {
  return {
    featureOn: jest.fn(async () => {
      if (on instanceof Error) throw on;
      return on;
    }),
    forgetFeature: jest.fn(),
    ...(confirm === null ? {} : { confirmTransaction: confirm ?? jest.fn(async () => confirmation) }),
  } as TransactionGateAuth & { featureOn: jest.Mock; forgetFeature: jest.Mock; confirmTransaction?: jest.Mock };
}

const featureOff = Object.assign(new Error('WalletFeatureDisabled'), {
  statusCode: 403,
  code: 'WalletFeatureDisabled',
});
const notAllowed = Object.assign(new Error('The operation either timed out or was not allowed.'), {
  name: 'NotAllowedError',
});

describe('confirmTransactionWithPasskey', () => {
  it('answers wallet-api’s confirmation of exactly the prepared payment while the feature is on', async () => {
    const auth = gateAuth(true);
    await expect(confirmTransactionWithPasskey(auth, payment)).resolves.toBe(confirmation);
    // The txid goes to the ceremony, which refuses a challenge that is not bound to exactly this transaction.
    expect(auth.confirmTransaction).toHaveBeenCalledWith({
      blockchain: 'BitcoinRegtest',
      prepareId: 'p-1',
      txid: 'ab'.repeat(32),
    });
    expect(auth.forgetFeature).not.toHaveBeenCalled();
  });

  it('changes nothing while the feature is off: no ceremony, no confirmation, also without the session passkey', async () => {
    for (const confirm of [undefined, null]) {
      const auth = gateAuth(false, confirm);
      await expect(confirmTransactionWithPasskey(auth, payment)).resolves.toBeUndefined();
      expect(auth.confirmTransaction?.mock.calls ?? []).toHaveLength(0);
    }
  });

  it('signs nothing when the state of the feature cannot be read', async () => {
    const auth = gateAuth(new Error('offline'));
    await expect(confirmTransactionWithPasskey(auth, payment)).rejects.toThrow(PASSKEY_CONFIRMATION_FAILED);
    expect(auth.confirmTransaction).not.toHaveBeenCalled();
  });

  it('refuses every payment of a session that does not know its passkey while the feature is on', async () => {
    await expect(confirmTransactionWithPasskey(gateAuth(true, null), payment)).rejects.toThrow(
      PASSKEY_CONFIRMATION_NO_PASSKEY,
    );
  });

  it.each<[string, unknown, string, boolean]>([
    ['the cancelled ceremony', notAllowed, PASSKEY_CONFIRMATION_CANCELLED, false],
    ['the package’s cancelled ceremony', { code: 'ceremony-cancelled' }, PASSKEY_CONFIRMATION_CANCELLED, false],
    ['a superseded ceremony', { code: 'ceremony-superseded' }, PASSKEY_CONFIRMATION_CANCELLED, false],
    ['an aborted ceremony', { name: 'AbortError' }, PASSKEY_CONFIRMATION_CANCELLED, false],
    ['a timed out ceremony', { name: 'TimeoutError' }, PASSKEY_CONFIRMATION_CANCELLED, false],
    ['another passkey', { code: 'credential-mismatch' }, PASSKEY_CONFIRMATION_FAILED, false],
    ['a challenge of another payment', { code: 'confirmation-mismatch' }, PASSKEY_CONFIRMATION_FAILED, false],
    ['no passkey of the session', { code: 'credential-required' }, PASSKEY_CONFIRMATION_NO_PASSKEY, false],
    ['a refused begin', { statusCode: 429, code: 'PrepareRateLimited' }, PASSKEY_CONFIRMATION_FAILED, false],
    // wallet-api switched the feature off after the gate read it as on: fail closed, read it again next time.
    ['the feature switched off (package)', { code: 'confirmation-unavailable' }, PASSKEY_CONFIRMATION_FAILED, true],
    ['the feature switched off (wallet-api)', featureOff, PASSKEY_CONFIRMATION_FAILED, true],
    ['no answer', new Error('network'), PASSKEY_CONFIRMATION_FAILED, false],
    ['nothing at all', undefined, PASSKEY_CONFIRMATION_FAILED, false],
  ])('fails with its own text for %s of wallet-api’s ceremony', async (_case, error, text, forgets) => {
    const refuse = jest.fn(async () => Promise.reject(error));
    const auth = gateAuth(true, refuse);
    await expect(confirmTransactionWithPasskey(auth, payment)).rejects.toThrow(text);
    expect(auth.forgetFeature).toHaveBeenCalledTimes(forgets ? 1 : 0);
  });

  // The page prepares the payment again by this code (prepareEnded), so the gate hands it on.
  it.each([
    [410, 'PrepareExpired'],
    [404, 'PrepareNotFound'],
  ])('hands on that the prepared payment can no longer be sent (%s %s)', async (statusCode, code) => {
    const auth = gateAuth(
      true,
      jest.fn(async () => Promise.reject({ statusCode, code })),
    );
    const failure = await confirmTransactionWithPasskey(auth, payment).catch((error: unknown) => error);
    expect(failure).toMatchObject({ code });
    expect(prepareEnded(failure)).toBe(true);
    expect(failure).not.toHaveProperty('reason');
    expect(auth.forgetFeature).not.toHaveBeenCalled();
  });

  it("hands on wallet-api's reason for it, which the page names", async () => {
    const auth = gateAuth(
      true,
      jest.fn(async () => Promise.reject({ statusCode: 410, code: 'PrepareExpired', reason: 'superseded' })),
    );
    const failure = await confirmTransactionWithPasskey(auth, payment).catch((error: unknown) => error);
    expect(endedNote(failure)).toBe(ENDED_SUPERSEDED_NOTE);
  });

  it("hands on wallet-api's refusal while another payment is still being sent, and prepares nothing for it", async () => {
    const unresolved = Object.assign(new Error('PaymentUnresolved'), { statusCode: 409, code: 'PaymentUnresolved' });
    const auth = gateAuth(
      true,
      jest.fn(async () => Promise.reject(unresolved)),
    );
    const failure = await confirmTransactionWithPasskey(auth, payment).catch((error: unknown) => error);
    expect(failure).toBe(unresolved);
    expect(prepareEnded(failure)).toBe(false);
    expect(passkeyErrorText(failure)).toBe(
      'Another payment from your account is still being sent. Please wait until it is sent or has failed.',
    );
  });

  it.each([
    [
      'OpenCryptoPayUnresolved',
      'You already paid this request or its payment is still being processed. It is not paid a second time; please wait for the result.',
    ],
    ['OpenCryptoPayNotRecoverable', 'The coins of this payment cannot be taken back now.'],
  ])("hands on wallet-api's refusal of a payment request that is not decided: %s", async (code, userMessage) => {
    const refusal = Object.assign(new Error(code), { statusCode: 409, code, userMessage, retryable: false });
    const auth = gateAuth(
      true,
      jest.fn(async () => Promise.reject(refusal)),
    );
    const failure = await confirmTransactionWithPasskey(auth, payment).catch((error: unknown) => error);
    expect(failure).toBe(refusal);
    expect(prepareEnded(failure)).toBe(false);
    expect(sendFailureText(failure)).toBe(userMessage);
  });

  // An address of the payment is not synced yet or cannot be followed, the chain data is not current, the spend lock is
  // held, or the payment was submitted already (wallet-api#430).
  it.each<[number, string, boolean, string]>([
    [503, 'ChainSyncStale', true, 'The Bitcoin network data is not up to date. Please try again in a few seconds.'],
    [
      409,
      'PrepareAlreadySubmitted',
      false,
      'This payment was already submitted. Please check its status before you pay again.',
    ],
    [409, 'AccountSyncPending', true, 'Your wallet is still being synchronised. Please try again in a few seconds.'],
    [409, 'TooManyAddresses', false, 'This wallet has asked for too many addresses. Please try again in a few days.'],
    [503, 'SpendLockBusy', true, 'The service is busy. Please try again in a few seconds.'],
  ])(
    "hands on wallet-api's refusal of the begin that is no failure of the passkey: %s %s",
    async (statusCode, code, retryable, userMessage) => {
      const refusal = Object.assign(new Error(code), { statusCode, code, userMessage, retryable });
      const auth = gateAuth(
        true,
        jest.fn(async () => Promise.reject(refusal)),
      );
      const failure = await confirmTransactionWithPasskey(auth, payment).catch((error: unknown) => error);
      expect(failure).toBe(refusal);
      expect(prepareEnded(failure)).toBe(false);
      expect(sendFailureText(failure)).toBe(userMessage);
      // Also without wallet-api's sentence no text blames the passkey.
      expect(passkeyErrorText({ statusCode, code })).not.toMatch(/passkey/i);
      expect(auth.forgetFeature).not.toHaveBeenCalled();
    },
  );

  it('never says that nothing was sent, nor prepares again, for a payment that was submitted already', async () => {
    const auth = gateAuth(
      true,
      jest.fn(async () => Promise.reject({ statusCode: 409, code: 'PrepareAlreadySubmitted' })),
    );
    const failure = await confirmTransactionWithPasskey(auth, payment).catch((error: unknown) => error);
    expect(prepareEnded(failure)).toBe(false);
    expect(passkeyErrorText(failure)).toBe(
      'This payment was already submitted. Please check its status before you pay again.',
    );
  });

  it('shows the gate’s texts as they are, and wallet-api’s refusals of a submit without a valid confirmation', () => {
    expect(PASSKEY_CONFIRMATION_CANCELLED).toBe(PASSKEY_ERROR_CONFIRMATION_CANCELLED);
    expect(PASSKEY_CONFIRMATION_FAILED).toBe(PASSKEY_ERROR_CONFIRMATION_FAILED);
    expect(PASSKEY_CONFIRMATION_NO_PASSKEY).toBe(PASSKEY_ERROR_CONFIRMATION_NO_PASSKEY);
    expect(passkeyErrorText(new Error(PASSKEY_CONFIRMATION_NO_PASSKEY))).toBe(PASSKEY_CONFIRMATION_NO_PASSKEY);
    expect(passkeyErrorText(new Error(PASSKEY_CONFIRMATION_CANCELLED))).toBe(PASSKEY_CONFIRMATION_CANCELLED);
    expect(passkeyErrorText(new Error(PASSKEY_CONFIRMATION_FAILED))).toBe(PASSKEY_CONFIRMATION_FAILED);
    expect(passkeyErrorText({ statusCode: 403, code: 'TransactionConfirmationRequired' })).toBe(
      PASSKEY_ERROR_CONFIRMATION_REQUIRED,
    );
    expect(passkeyErrorText({ statusCode: 400, code: 'TransactionConfirmationInvalid' })).toBe(
      PASSKEY_ERROR_CONFIRMATION_FAILED,
    );
    expect(passkeyErrorText({ code: 'confirmation-unavailable' })).toBe(PASSKEY_ERROR_CONFIRMATION_FAILED);
  });
});

// The same gate for a payment on an EVM network: it is bound to the signing hash the device computed.
describe('confirmEvmTransactionWithPasskey', () => {
  const evmPayment = { network: 'Ethereum' as const, prepareId: 'p-1', signingHash: `0x${'cd'.repeat(32)}` };

  it('answers wallet-api’s confirmation of exactly the prepared payment while the feature is on', async () => {
    const auth = gateAuth(true);
    await expect(
      confirmEvmTransactionWithPasskey(auth as never, { ...evmPayment, more: 'not handed on' } as never),
    ).resolves.toBe(confirmation);
    expect(auth.confirmTransaction).toHaveBeenCalledWith(evmPayment);
  });

  it('confirms nothing while the feature is off, and signs nothing without the feature’s state or the passkey', async () => {
    await expect(confirmEvmTransactionWithPasskey(gateAuth(false) as never, evmPayment)).resolves.toBeUndefined();
    await expect(confirmEvmTransactionWithPasskey(gateAuth(new Error('x')) as never, evmPayment)).rejects.toThrow(
      PASSKEY_CONFIRMATION_FAILED,
    );
    await expect(confirmEvmTransactionWithPasskey(gateAuth(true, null) as never, evmPayment)).rejects.toThrow(
      PASSKEY_CONFIRMATION_NO_PASSKEY,
    );
    const cancelled = jest.fn(async () => Promise.reject(notAllowed));
    await expect(confirmEvmTransactionWithPasskey(gateAuth(true, cancelled) as never, evmPayment)).rejects.toThrow(
      PASSKEY_CONFIRMATION_CANCELLED,
    );
  });
});

describe('the state of wallet-api’s feature per session', () => {
  const token = 'gate-token';
  beforeEach(() => forgetTransactionConfirmationState(token));

  // The cases of the one reader of wallet-api's features (passkey-wallet-features.ts): only a switch the answer names
  // itself as `true` is on; an absent one, an inherited one and any other value are off.
  const inherited = Object.create({ transactionPasskeyConfirmation: true }) as Record<string, boolean>;
  const featureCases: [string, Record<string, unknown> | undefined, boolean][] = [
    ['on', { transactionPasskeyConfirmation: true }, true],
    ['off', { transactionPasskeyConfirmation: false }, false],
    ['absent', {}, false],
    ['without features', undefined, false],
    ['inherited, not its own', inherited, false],
    ['a text instead of true', { transactionPasskeyConfirmation: 'true' }, false],
  ];

  it.each(featureCases)(
    'reads transactionPasskeyConfirmation of the config it loads: %s',
    async (_case, features, on) => {
      expect(TRANSACTION_CONFIRMATION_FEATURE).toBe('transactionPasskeyConfirmation');
      const load = jest.fn(async () => ({ families, ...(features ? { features } : {}) }) as never);
      await expect(transactionConfirmationOn(token, load)).resolves.toBe(on);
    },
  );

  it.each(featureCases)(
    'reads transactionPasskeyConfirmation of the config the desk saw: %s',
    async (_case, features, on) => {
      rememberWalletConfig(token, { families, ...(features ? { features } : {}) } as never);
      const load = jest.fn();
      await expect(transactionConfirmationOn(token, load)).resolves.toBe(on);
      expect(load).not.toHaveBeenCalled();
    },
  );

  it('keeps the answer the desk saw, without a request, until it is forgotten', async () => {
    rememberWalletConfig(token, { families, features: { transactionPasskeyConfirmation: true } });
    const load = jest.fn(async () => ({ families, features: { transactionPasskeyConfirmation: false } }));
    await expect(transactionConfirmationOn(token, load)).resolves.toBe(true);
    expect(load).not.toHaveBeenCalled();
    rememberWalletConfig(token, { families });
    await expect(transactionConfirmationOn(token, load)).resolves.toBe(false);
    forgetTransactionConfirmationState(token);
    load.mockResolvedValueOnce({ families, features: { transactionPasskeyConfirmation: true } });
    await expect(transactionConfirmationOn(token, load)).resolves.toBe(true);
    await expect(transactionConfirmationOn(token, load)).resolves.toBe(true);
    expect(load).toHaveBeenCalledTimes(1);
    // Kept per session: another session reads its own.
    await expect(transactionConfirmationOn('other-token', load)).resolves.toBe(false);
    forgetTransactionConfirmationState('other-token');
  });

  it('keeps no failed load, and a later answer is not replaced by an older failure', async () => {
    const load = jest.fn();
    load.mockRejectedValueOnce(new Error('offline'));
    await expect(transactionConfirmationOn(token, load)).rejects.toThrow('offline');
    load.mockResolvedValueOnce({ families, features: { transactionPasskeyConfirmation: true } });
    await expect(transactionConfirmationOn(token, load)).resolves.toBe(true);

    // A load that fails after the desk handed over a newer answer leaves that answer in place.
    forgetTransactionConfirmationState(token);
    let fail: (error: Error) => void = () => undefined;
    load.mockReturnValueOnce(new Promise((_resolve, reject) => (fail = reject)));
    const pending = transactionConfirmationOn(token, load);
    rememberWalletConfig(token, { families, features: { transactionPasskeyConfirmation: false } });
    fail(new Error('offline'));
    await expect(pending).rejects.toThrow('offline');
    await expect(transactionConfirmationOn(token, load)).resolves.toBe(false);
    expect(load).toHaveBeenCalledTimes(3);
  });
});
