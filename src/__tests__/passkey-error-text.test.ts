// passkey-host imports the wallet SDK for RP_IDS; none of its SDK use runs here.
jest.mock('@dfx.swiss/wallet', () => ({ RP_IDS: {} }));

import { readdirSync, readFileSync, statSync } from 'fs';
import { join } from 'path';
import { DEVICE_ERROR_TEXT } from '../hardware/device-transport';
import {
  lastUnshownErrorCode,
  markPasswordConfirmation,
  PASSKEY_APP_ERROR_TEXTS,
  PASSKEY_MULTISIG_ERROR_TEXTS,
  PASSKEY_DEVICE_ERROR_TEXTS,
  PASSKEY_ERROR_CONFIRMATION_REQUIRED,
  PASSKEY_ERROR_PASSWORD_CONFIRMATION_FAILED,
  PASSKEY_ERROR_PASSWORD_CONFIRMATION_UNAVAILABLE,
  PASSKEY_ERROR_DESTINATION,
  PASSKEY_ERROR_DID_NOT_UNLOCK,
  PASSKEY_ERROR_EVM_FEE_FUNDS,
  PASSKEY_ERROR_EVM_REFUSED,
  PASSKEY_ERROR_EVM_WOULD_REVERT,
  PASSKEY_ERROR_PREPARE_ENDED,
  PASSKEY_ERROR_FALLBACK,
  PASSKEY_ERROR_FOREIGN_DEVICE,
  PASSKEY_ERROR_FRAMED,
  PASSKEY_ERROR_FUNDS,
  PASSKEY_ERROR_IN_APP,
  PASSKEY_ERROR_LOGIN_MISMATCH,
  PASSKEY_ERROR_NOT_CONFIRMED,
  PASSKEY_ERROR_NOT_VERIFIED,
  PASSKEY_ERROR_NOT_SENT,
  PASSKEY_ERROR_OUTCOME_UNKNOWN,
  PASSKEY_ERROR_PAYMENT_MISMATCH,
  PASSKEY_ERROR_PLATFORM,
  PASSKEY_ERROR_PRF,
  PASSKEY_ERROR_RATE_LIMITED,
  PASSKEY_ERROR_SEED_MISMATCH,
  PASSKEY_ERROR_SESSION,
  PASSKEY_ERROR_SYNCING,
  PASSKEY_ERROR_UNKNOWN_PASSKEY,
  PASSKEY_ERROR_UNREACHABLE,
  PASSKEY_ERROR_WALLET_NAME,
  PASSKEY_ERROR_WRONG_HOST,
  PASSKEY_ERROR_WRONG_NETWORK,
  isFeeRateRefusal,
  passkeyErrorCode,
  passkeyErrorMessage,
  passkeyErrorText,
  passkeyLoginErrorText,
  passkeyPasswordWrong,
  passwordConfirmationText,
  PASSKEY_ERROR_PASSWORD_CONFIRMATION_CANCELLED,
  PASSKEY_ERROR_SWAP_CAP,
  resetUnshownErrorCode,
  SPARK_SEND_REFUSAL_TEXTS,
  SPARK_SEND_SWAP_ERROR_TEXTS,
  SPEED_UP_ERROR_TEXTS,
  speedUpErrorMessage,
  WALLET_API_ERROR_TEXTS,
  WALLET_PACKAGE_ERROR_TEXTS,
} from '../components/home/wallet/passkey-error-text';
import { WALLET_SPARK_SEND_SWAP_ERROR_CODES } from '@dfx.swiss/core';
import {
  PASSKEY_IN_APP_HEADING,
  PASSKEY_PLATFORM_BLOCK,
  PASSKEY_PRF_UNSUPPORTED,
  PASSKEY_SEED_MISMATCH,
  PASSKEY_UNKNOWN_HEADING,
  PASSKEY_WRONG_HOST,
  passkeyMessage,
} from '../components/home/wallet/passkey-host';
import { PASSKEY_WALLET_NAME_REJECTED } from '../components/home/wallet/passkey-wallet-name';
import de from '../translations/languages/de.json';
import fr from '../translations/languages/fr.json';
import italian from '../translations/languages/it.json';

beforeEach(() => resetUnshownErrorCode());

describe('isFeeRateRefusal', () => {
  it("is wallet-api's FeeRateOutOfRange or the package's invalid-fee-rate, also wrapped, and nothing else", () => {
    expect(isFeeRateRefusal(Object.assign(new Error('x'), { code: 'FeeRateOutOfRange' }))).toBe(true);
    expect(isFeeRateRefusal(Object.assign(new Error('x'), { code: 'invalid-fee-rate' }))).toBe(true);
    const inner = Object.assign(new Error('inner'), { code: 'FeeRateOutOfRange' });
    expect(isFeeRateRefusal(Object.assign(new Error('outer'), { code: 'submit-refused', cause: inner }))).toBe(true);
    expect(isFeeRateRefusal(Object.assign(new Error('x'), { code: 'InsufficientFunds' }))).toBe(false);
    expect(isFeeRateRefusal(new Error('no code'))).toBe(false);
  });
});

describe('passkeyPasswordWrong', () => {
  it('is only the encrypted secret that the password could not open', () => {
    expect(passkeyPasswordWrong({ code: 'encrypted-secret-unreadable', reason: 'slot-auth-failed' })).toBe(true);
    expect(passkeyPasswordWrong({ code: 'encrypted-secret-unreadable', reason: 'corrupt' })).toBe(false);
    expect(passkeyPasswordWrong({ code: 'other', reason: 'slot-auth-failed' })).toBe(false);
    expect(passkeyPasswordWrong(null)).toBe(false);
    expect(passkeyPasswordWrong('slot-auth-failed')).toBe(false);
  });
});

// The shapes the packages throw, as in their sources: @dfx.swiss/core's ApiException (statusCode, message, code;
// packages/core/src/definitions/error.ts) and @dfx.swiss/wallet's WalletError (code, message, cause;
// packages/wallet/src/util/errors.ts). Their ES module builds are not transformed by this Jest setup.
class ApiException extends Error {
  constructor(
    readonly statusCode: number,
    message: string,
    readonly code?: string,
  ) {
    super(message);
    this.name = 'ApiException';
  }
}

class WalletError extends Error {
  constructor(
    readonly code: string,
    message?: string,
    options?: { cause?: unknown },
  ) {
    super(message ?? code, options);
    this.name = new.target.name;
  }
}

class PasskeyError extends WalletError {}

class BitcoinSubmitError extends WalletError {
  constructor(
    code: 'submit-unknown' | 'submit-refused',
    message: string,
    readonly prepared: unknown,
    readonly signed: unknown,
    options?: { cause?: unknown },
  ) {
    super(code, message, options);
  }
}

// wallet-api answers `{ statusCode, code, message }` with `message` repeating `code`; @dfx.swiss/core turns it into an
// ApiException with `code` set.
function apiError(code: string, status = 400): ApiException {
  return new ApiException(status, code, code);
}

describe('wallet-api codes', () => {
  it.each(Object.entries(WALLET_API_ERROR_TEXTS))('%s', (code, text) => {
    expect(passkeyErrorMessage(apiError(code))).toBe(text ?? PASSKEY_ERROR_FALLBACK);
    expect(passkeyErrorText(apiError(code))).toBe(text ?? undefined);
    expect(lastUnshownErrorCode()).toBe(text === null ? code : undefined);
  });

  it('shows the examples of the measure', () => {
    expect(passkeyMessage(apiError('DestinationWrongNetwork'))).toBe(
      'This address belongs to another Bitcoin network.',
    );
    expect(passkeyMessage(apiError('InsufficientFunds', 422))).toBe(
      'Your balance is not enough for this (including the network fee).',
    );
    expect(passkeyMessage(apiError('ChainSyncStale', 503))).toBe(
      'The data is being updated. Please try again in a minute.',
    );
    expect(PASSKEY_ERROR_WRONG_NETWORK).toBe(passkeyMessage(apiError('DestinationWrongNetwork')));
    expect(PASSKEY_ERROR_FUNDS).toBe(passkeyMessage(apiError('InsufficientFunds')));
    expect(PASSKEY_ERROR_SYNCING).toBe(passkeyMessage(apiError('ChainSyncStale')));
  });
});

// The codes this change and its package bump added, each with the text the screen shows, written out: a change of the
// table fails here (the loops above only read the table back). `null`: the general sentence, and the code is kept for
// the diagnostic.
describe('the codes of the passkey confirmation and of core 1.0.0-beta.30 and wallet 1.0.0-beta.36', () => {
  const FAILED = 'Your passkey could not confirm this. Nothing was sent. Please try again.';
  const RATE = 'Too many attempts in a short time. Please wait a few minutes and try again.';
  const NOT_POSSIBLE = 'This transaction cannot be sped up.';
  const CONFIRMED = 'This transaction is already confirmed. It does not need to be sped up.';
  it.each<[string, string | null]>([
    ['confirmation-required', FAILED],
    ['confirmation-mismatch', FAILED],
    ['confirmation-unavailable', FAILED],
    [
      'credential-required',
      'Nothing was sent. To confirm payments, sign out and open your wallet again with your passkey.',
    ],
    ['wallet-name-not-supported', null],
    ['invalid-addresses', null],
    // Speed up (wallet-api's bitcoinSpeedUp) names the device's check of a prepared speed-up.
    ['speed-up-mismatch', 'The prepared speed-up does not match this transaction. Nothing was signed.'],
  ])('wallet code %s', (code, text) => {
    expect(passkeyErrorText(new WalletError(code, `internal detail of ${code}`))).toBe(text ?? undefined);
    expect(lastUnshownErrorCode()).toBe(text === null ? code : undefined);
  });

  it.each<[string, string | null]>([
    ['TransactionConfirmationRequired', 'Please confirm this payment with your passkey. Nothing was sent.'],
    ['TransactionConfirmationInvalid', FAILED],
    ['WalletNameInvalid', 'This wallet name cannot be used. Please choose another name.'],
    ['WalletNameNotSupported', null],
    ['WalletSettingsRateLimited', RATE],
    // The speed-up routes (wallet-api's bitcoinSpeedUp): the texts of Speed up, which the review and the page show.
    [
      'AncestryUnknown',
      'Not everything about this transaction or the unconfirmed transactions it depends on is known yet, so it cannot be sped up now. Please try again later.',
    ],
    ['FeeRateTooLow', 'The new fee rate must be higher than the current one. Choose a higher fee rate.'],
    [
      'OutputAlreadySpent',
      'The amount of this transaction is already used by another payment, so it cannot be sped up now.',
    ],
    ['OutputBelowCost', 'Too little of this incoming amount would remain after the network fee at this fee rate.'],
    ['OutputNotSpendable', NOT_POSSIBLE],
    ['ParentConfirmed', CONFIRMED],
    [
      'ParentFeeSufficient',
      'This transaction cannot be sped up at this fee rate. Only a higher fee rate can speed it up.',
    ],
    [
      'ParentIsOutgoingPayment',
      'This transaction is a payment your account sent. It cannot be sped up as an incoming transaction here.',
    ],
    ['ParentNotFound', NOT_POSSIBLE],
    [
      'ParentReplaced',
      'This transaction was replaced, or is being replaced, by another transaction, or the Bitcoin network dropped it. It cannot be sped up.',
    ],
    ['PaymentAlreadyConfirmed', CONFIRMED],
    ['PaymentNotReplaceable', NOT_POSSIBLE],
    ['PaymentSpedUp', 'A faster version of this transaction takes its place.'],
    ['PaymentSpentOnward', 'Another payment already spends part of this transaction, so it cannot be sped up now.'],
    ['SpeedUpNotPossible', NOT_POSSIBLE],
    [
      'SpeedUpSendsEverything',
      'This payment sent everything, and the wallet has no further confirmed coins for the higher network fee.',
    ],
  ])('wallet-api code %s', (code, text) => {
    expect(passkeyErrorText(apiError(code))).toBe(text ?? undefined);
    expect(lastUnshownErrorCode()).toBe(text === null ? code : undefined);
  });

  // The two sentences hold for every cause of their code on wallet-api develop (since DFXswiss/wallet-api#204) and on a
  // wallet-api before #204: ParentReplaced also
  // while the newer version of the transaction is only queued (so it may still wait in the mempool), AncestryUnknown also
  // while only the transaction's own fee is not stored. Written out in every language.
  it.each([
    [
      'ParentReplaced',
      'Diese Transaktion wurde oder wird durch eine andere Transaktion ersetzt, oder das Bitcoin-Netzwerk hat sie verworfen. Sie kann nicht beschleunigt werden.',
      'Cette transaction a été remplacée par une autre transaction ou est en cours de remplacement, ou le réseau Bitcoin l’a abandonnée. Elle ne peut pas être accélérée.',
      'Questa transazione è stata sostituita da un’altra transazione o è in corso di sostituzione, oppure la rete Bitcoin l’ha scartata. Non può essere accelerata.',
    ],
    [
      'AncestryUnknown',
      'Über diese Transaktion oder die unbestätigten Transaktionen, von denen sie abhängt, ist noch nicht alles bekannt. Deshalb kann sie jetzt nicht beschleunigt werden. Bitte versuche es später noch einmal.',
      'Tout n’est pas encore connu de cette transaction ou des transactions non confirmées dont elle dépend ; elle ne peut donc pas être accélérée maintenant. Veuillez réessayer plus tard.',
      'Non tutto di questa transazione o delle transazioni non confermate da cui dipende è ancora noto, quindi ora non può essere accelerata. Riprova più tardi.',
    ],
  ])('wallet-api code %s in German, French and Italian', (code, german, french, italianText) => {
    const text = passkeyErrorText(apiError(code)) as string;
    const home = [de, fr, italian].map((catalog) => catalog['screens/home'] as Record<string, string>);
    expect(home.map((messages) => messages[text])).toEqual([german, french, italianText]);
  });
});

// @dfx.swiss/wallet 2.0.0-beta.10 (DFXswiss/packages#405): BitcoinSend re-checks the prepared transaction after the
// review and again right before the signature, and runs the app's check between the passkey confirmation and the
// signature (`beforeSign`). Each refusal signs nothing and releases the prepared transaction, so each text says that
// nothing was sent, written out here: a change of the table fails.
describe('the refusals of the re-check before the signature (wallet 2.0.0-beta.10)', () => {
  it.each<[string, string]>([
    ['prepare-expired', 'This payment can no longer be sent. Nothing was sent. Please start it again.'],
    [
      'prepare-changed',
      'The payment no longer matches what you confirmed. Nothing was sent. Please start the payment again.',
    ],
    ['sign-check-refused', 'This payment can no longer be signed. Nothing was sent. Please start it again.'],
  ])('wallet code %s', (code, text) => {
    expect(passkeyErrorText(new WalletError(code, `internal detail of ${code}`))).toBe(text);
    expect(passkeyErrorMessage(new WalletError(code, `internal detail of ${code}`))).not.toBe(PASSKEY_ERROR_FALLBACK);
    expect(lastUnshownErrorCode()).toBeUndefined();
    expect(passkeyErrorCode(new WalletError(code))).toBe(code);
  });

  it('keeps the code of a refusal whose check threw, and shows the text of the refusal, not of its cause', () => {
    const thrown = new WalletError('sign-check-refused', 'The transaction could not be checked: nothing was signed', {
      cause: new Error('session store unreadable'),
    });
    expect(passkeyErrorText(thrown)).toBe(
      'This payment can no longer be signed. Nothing was sent. Please start it again.',
    );
  });
});

describe('wallet package codes', () => {
  it.each(Object.entries(WALLET_PACKAGE_ERROR_TEXTS))('%s', (code, text) => {
    const error = /^[A-Z]/.test(code)
      ? new DOMException('The operation either timed out or was not allowed.', code)
      : new WalletError(code, `internal detail of ${code}`);
    expect(passkeyErrorMessage(error)).toBe(text ?? PASSKEY_ERROR_FALLBACK);
    expect(lastUnshownErrorCode()).toBe(text === null ? code : undefined);
  });

  it('has a text for every code the installed @dfx.swiss/wallet throws', () => {
    const root = join(__dirname, '../../node_modules/@dfx.swiss/wallet/dist');
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir)) {
        const path = join(dir, entry);
        if (statSync(path).isDirectory()) walk(path);
        else if (path.endsWith('.js')) files.push(path);
      }
    };
    walk(root);
    // WalletError and every subclass with a code argument (for example ImportMnemonicError, which passes its code on),
    // and the factories that build one (signerError of the Spark device signer, proofError of the Spark identity
    // proof); the built-in errors and the subclasses that take a reason under a fixed code (SparkSendMismatchError,
    // EncryptedSecretUnreadableError with `encrypted-secret-unreadable`, SparkSighashError with
    // `spark-sighash-mismatch`, SparkReceiveMismatchError with `spark-receive-mismatch`; their fixed code is found
    // through `super`) are left out.
    const pattern = /(?:new (\w*)Error|super|signerError|proofError)\(\s*'([a-z0-9-]+)'/g;
    const notCodes = [
      '',
      'Type',
      'Range',
      'Syntax',
      'Reference',
      'SparkSendMismatch',
      'EncryptedSecretUnreadable',
      'SparkSighash',
      'SparkReceiveMismatch',
      // SparkLnurlMismatchError takes the part of a scan-to-pay check that failed (for example `lnurl-offer`) under its
      // fixed code `spark-lnurl-mismatch`.
      'SparkLnurlMismatch',
      // EvmDestinationMismatchError takes the part that differs (for example `kind`) under `evm-destination-mismatch`.
      'EvmDestinationMismatch',
    ];
    const codes = new Set<string>();
    for (const file of files) {
      for (const match of readFileSync(file, 'utf8').matchAll(pattern)) {
        if (match[1] === undefined || !notCodes.includes(match[1])) codes.add(match[2]);
      }
    }
    // The codes ImportMnemonicError names in its type.
    const mnemonic = readFileSync(join(root, 'imported-seed/bip39.d.ts'), 'utf8');
    const union = /type ImportMnemonicErrorCode\s*=([^;]+);/.exec(mnemonic)?.[1] ?? '';
    const mnemonicCodes = [...union.matchAll(/'([a-z0-9-]+)'/g)].map((match) => match[1]);
    expect(mnemonicCodes.length).toBeGreaterThan(3);
    for (const code of mnemonicCodes) codes.add(code);
    expect(codes.size).toBeGreaterThan(40);
    const missing = [...codes].filter((code) => !(code in WALLET_PACKAGE_ERROR_TEXTS));
    expect(missing).toEqual([]);
  });

  // The cap of a leaf swap: the app shows the package's ready sentence for it (SPARK_SWAP_TOO_LARGE_MESSAGE), with the
  // package's cap (SPARK_SWAP_MAX_SATS). Read from the installed build, which this Jest setup does not load.
  it('shows the sentence and the cap of a leaf swap exactly as the installed @dfx.swiss/wallet names them', () => {
    const root = join(__dirname, '../../node_modules/@dfx.swiss/wallet/dist');
    const source = readFileSync(join(root, 'spark/device/spark-sighash-rule.js'), 'utf8');
    const literal = /SPARK_SWAP_TOO_LARGE_MESSAGE\s*=\s*((?:'[^']*'\s*\+?\s*)+);/.exec(source)?.[1] ?? '';
    const message = [...literal.matchAll(/'([^']*)'/g)].map((match) => match[1]).join('');
    expect(message).not.toBe('');
    expect(PASSKEY_ERROR_SWAP_CAP).toBe(message);
    const cap = /SPARK_SWAP_MAX_SATS\s*=\s*BigInt\(([\d_]+)\)/.exec(source)?.[1] ?? '';
    expect(Number(cap.replace(/_/g, '')).toLocaleString('en-US')).toBe('1,000,000');
    expect(PASSKEY_ERROR_SWAP_CAP).toContain('1,000,000 sats');
    expect(WALLET_PACKAGE_ERROR_TEXTS['spark-swap-too-large']).toBe(PASSKEY_ERROR_SWAP_CAP);
    expect(SPARK_SEND_SWAP_ERROR_TEXTS['swap-cap']).toBe(PASSKEY_ERROR_SWAP_CAP);
  });

  // The codes of this round whose sentence no screen test reads: each in its own words, never the fallback.
  it.each([
    [
      'spark-receive-mismatch',
      new WalletError('spark-receive-mismatch', 'payment-request'),
      "This payment request is not your wallet's own.",
    ],
    [
      'spark-swap-changed',
      new WalletError('spark-swap-changed', 'changed'),
      'The payment no longer matches what you confirmed.',
    ],
    [
      'SparkAnswerTooLarge',
      apiError('SparkAnswerTooLarge', 413),
      'The signature of your device for this payment was too large to be stored. Nothing was sent.',
    ],
    [
      'answer-too-large',
      new WalletError('answer-too-large', 'answer'),
      'The signature of your device for this payment was too large to be stored. Nothing was sent.',
    ],
    ['leaf-limit', new WalletError('leaf-limit', 'leaves'), 'This amount is too large to send in one payment.'],
    [
      'spark-send-too-large',
      new WalletError('spark-send-too-large', 'leaves'),
      'This amount is too large to send in one payment.',
    ],
    [
      'spark-send-cancelled',
      new WalletError('spark-send-cancelled', 'cancelled'),
      'The payment was cancelled. Nothing was sent.',
    ],
    [
      'confirmation-failed',
      new WalletError('confirmation-failed', 'second confirmation'),
      'The payment could not be confirmed. Nothing was sent. Please try again.',
    ],
  ])('shows its own sentence for %s', (_code, error, sentence) => {
    expect(passkeyErrorMessage(error)).toContain(sentence);
    expect(lastUnshownErrorCode()).toBeUndefined();
  });

  // An answer of the device that wallet-api could not store is not an amount that is too large: the amount sentence
  // would send the user to a smaller amount that fails the same way.
  it.each([apiError('SparkAnswerTooLarge', 413), new WalletError('answer-too-large', 'answer')])(
    'never shows the amount sentence for an answer too large to store (%#)',
    (error) => {
      expect(passkeyErrorMessage(error)).not.toContain('This amount is too large');
    },
  );

  it('has a sentence for every swap code of the installed @dfx.swiss/core, and for every refusal a send carries', () => {
    expect(Object.keys(SPARK_SEND_SWAP_ERROR_TEXTS).sort()).toEqual([...WALLET_SPARK_SEND_SWAP_ERROR_CODES].sort());
    for (const text of [...Object.values(SPARK_SEND_SWAP_ERROR_TEXTS), ...Object.values(SPARK_SEND_REFUSAL_TEXTS)]) {
      expect(text).toMatch(/^[A-Z].*\.$/);
      expect(text).not.toMatch(/[a-z]+-[a-z]+/);
    }
    expect(Object.keys(SPARK_SEND_REFUSAL_TEXTS).sort()).toEqual([
      'never-signed',
      'renew-context',
      'renew-job',
      'signer-refused',
    ]);
  });

  it("has a text for every code of the installed @dfx.swiss/core's WalletApiErrorCode", () => {
    const definitions = readFileSync(
      join(__dirname, '../../node_modules/@dfx.swiss/core/dist/definitions/wallet-api.d.ts'),
      'utf8',
    );
    const union = /export type WalletApiErrorCode\s*=([^;]+);/.exec(definitions)?.[1] ?? '';
    const codes = [...union.matchAll(/'([A-Za-z]+)'/g)].map((match) => match[1]);
    expect(codes.length).toBeGreaterThan(30);
    const missing = codes.filter((code) => !(code in WALLET_API_ERROR_TEXTS));
    expect(missing).toEqual([]);
  });
});

// An e-mail account has no passkey (owner decision of 2026-12-15): the wallet client marks the failures of its
// confirmation, and their passkey-worded codes read without the passkey; an unmarked error keeps its text.
describe('the confirmation of an e-mail session', () => {
  it('reads a marked passkey-worded refusal without the passkey, also when it is wrapped', () => {
    const refusal = Object.assign(new Error('TransactionConfirmationRequired'), {
      statusCode: 403,
      code: 'TransactionConfirmationRequired',
    });
    expect(passkeyErrorText(refusal)).toBe(PASSKEY_ERROR_CONFIRMATION_REQUIRED);
    markPasswordConfirmation(refusal);
    expect(passkeyErrorText(refusal)).toBe(PASSKEY_ERROR_PASSWORD_CONFIRMATION_FAILED);
    // A wrapper the mark was not put on still finds it on the error it wraps.
    expect(passkeyErrorText({ code: 'submit-refused', cause: refusal })).toBe(
      PASSKEY_ERROR_PASSWORD_CONFIRMATION_FAILED,
    );
  });

  it("replaces wallet-api's sentence of a passkey-worded refusal only, and keeps every code", () => {
    const worded = { code: 'submit-refused', refusal: { code: 'TransactionConfirmationInvalid', userMessage: 'x' } };
    const withoutSentence = { code: 'submit-refused', refusal: { code: 'TransactionConfirmationRequired' } };
    const other = { code: 'submit-refused', refusal: { code: 'PrepareExpired', userMessage: 'y' } };
    for (const error of [worded, withoutSentence, other]) markPasswordConfirmation(error);
    // wallet-api's refusal is its answer, not an error the app wraps: it gets the neutral sentence, never the mark.
    expect(worded.refusal).toEqual({
      code: 'TransactionConfirmationInvalid',
      userMessage: PASSKEY_ERROR_PASSWORD_CONFIRMATION_FAILED,
    });
    expect(withoutSentence.refusal).toEqual({ code: 'TransactionConfirmationRequired' });
    expect(other.refusal).toEqual({ code: 'PrepareExpired', userMessage: 'y' });
    // The failure itself carries the mark, so read as the pages read it, a refusal without wallet-api's sentence names
    // no passkey either.
    expect(withoutSentence).toHaveProperty('passwordConfirmation', true);
    expect(passkeyErrorText(withoutSentence)).toBe(PASSKEY_ERROR_PASSWORD_CONFIRMATION_FAILED);
    // A marked error whose code speaks of no passkey keeps its text.
    expect(passkeyErrorText(other)).toBe(PASSKEY_ERROR_PREPARE_ENDED);
  });

  it('marks nothing that is no object', () => {
    expect(() => markPasswordConfirmation(undefined)).not.toThrow();
    expect(() => markPasswordConfirmation('text')).not.toThrow();
  });

  // A Lightning send reaches the page as a code of the package's state, not as an error the client marked.
  it('words every code of a Lightning send whose text names the passkey as the password confirmation', () => {
    expect(passwordConfirmationText('passkey-declined')).toBe(PASSKEY_ERROR_PASSWORD_CONFIRMATION_CANCELLED);
    for (const code of [
      'TransactionConfirmationRequired',
      'TransactionConfirmationInvalid',
      'confirmation-required',
      'transaction-confirmation-restart',
      'passkey-challenge-expired',
      'passkey-challenge-used',
      'passkey-not-started',
      'ChallengeInvalid',
    ]) {
      expect([code, passwordConfirmationText(code)]).toEqual([code, PASSKEY_ERROR_PASSWORD_CONFIRMATION_FAILED]);
      expect(passkeyErrorMessage({ code })).toMatch(/passkey/i);
    }
    // Every other code keeps its own text, which names no passkey.
    expect(passwordConfirmationText('spark-send-expired')).toBeUndefined();
    expect(passwordConfirmationText('toString')).toBeUndefined();
    expect(passwordConfirmationText(undefined)).toBeUndefined();
    for (const text of [PASSKEY_ERROR_PASSWORD_CONFIRMATION_CANCELLED, PASSKEY_ERROR_PASSWORD_CONFIRMATION_FAILED]) {
      expect(text).not.toMatch(/passkey/i);
    }
  });
});

describe('errors without a code', () => {
  it.each([
    [0, PASSKEY_ERROR_UNREACHABLE],
    [408, PASSKEY_ERROR_UNREACHABLE],
    [429, PASSKEY_ERROR_RATE_LIMITED],
    [502, PASSKEY_ERROR_UNREACHABLE],
    [503, PASSKEY_ERROR_UNREACHABLE],
    [504, PASSKEY_ERROR_UNREACHABLE],
  ])('status %s', (status, text) => {
    expect(passkeyMessage(new ApiException(status, 'Network error: Failed to fetch'))).toBe(text);
    expect(lastUnshownErrorCode()).toBeUndefined();
  });

  it.each([401, 404, 500])('keeps status %s out of the screen and in the diagnostic', (status) => {
    expect(passkeyMessage(new ApiException(status, 'Signature rejected'))).toBe(PASSKEY_ERROR_FALLBACK);
    expect(lastUnshownErrorCode()).toBe(`HTTP ${status}`);
  });

  it('takes a 404 without a code at the login for a missing wallet-api', () => {
    const missing = new ApiException(404, 'Cannot POST /v1/wallet/passkey/authenticate/begin');
    expect(passkeyLoginErrorText(missing)).toBe(PASSKEY_ERROR_UNREACHABLE);
    expect(passkeyLoginErrorText({ cause: { statusCode: 404 } })).toBe(PASSKEY_ERROR_UNREACHABLE);
    expect(passkeyErrorText(missing)).toBeUndefined();
    // wallet-api's own 404s carry a code.
    expect(passkeyLoginErrorText(apiError('PasskeyCredentialNotFound', 404))).toBe(PASSKEY_ERROR_UNKNOWN_PASSKEY);
    expect(passkeyLoginErrorText(apiError('HttpError', 404))).toBeUndefined();
    expect(passkeyLoginErrorText(new ApiException(502, 'Bad Gateway'))).toBe(PASSKEY_ERROR_UNREACHABLE);
    expect(passkeyLoginErrorText(new ApiException(500, 'Internal Server Error'))).toBeUndefined();
    expect(passkeyLoginErrorText('nope')).toBeUndefined();
  });

  it('says the session ended only for wallet-api codes', () => {
    expect(passkeyMessage(apiError('SessionRequired', 401))).toBe(PASSKEY_ERROR_SESSION);
    expect(passkeyMessage(new ApiException(401, 'Unauthorized'))).not.toBe(PASSKEY_ERROR_SESSION);
  });

  it('chooses no text by the message of a codeless TypeError', () => {
    // A failed fetch reaches the wallet as @dfx.swiss/core's status 0, never as a bare TypeError.
    expect(passkeyMessage({ statusCode: 0, message: 'Network error: Failed to fetch' })).toBe(
      PASSKEY_ERROR_UNREACHABLE,
    );
    expect(passkeyMessage(new TypeError('Failed to fetch'))).toBe(PASSKEY_ERROR_FALLBACK);
    expect(passkeyMessage(new TypeError("Cannot read properties of undefined (reading 'network')"))).toBe(
      PASSKEY_ERROR_FALLBACK,
    );
  });

  it('never shows a raw message', () => {
    expect(passkeyMessage(new Error('wallet-api returned no session token'))).toBe(PASSKEY_ERROR_FALLBACK);
    expect(passkeyMessage(new Error('Invalid amount in sats: 1.5'))).toBe(PASSKEY_ERROR_FALLBACK);
    expect(passkeyMessage(new Error(''))).toBe(PASSKEY_ERROR_FALLBACK);
    expect(passkeyMessage('nope')).toBe(PASSKEY_ERROR_FALLBACK);
    expect(passkeyMessage(undefined)).toBe(PASSKEY_ERROR_FALLBACK);
    expect(passkeyMessage(null)).toBe(PASSKEY_ERROR_FALLBACK);
    expect(lastUnshownErrorCode()).toBeUndefined();
  });

  it('shows the texts the wallet throws itself', () => {
    for (const text of PASSKEY_APP_ERROR_TEXTS) expect(passkeyMessage(new Error(text))).toBe(text);
  });
});

describe('speedUpErrorMessage', () => {
  it.each(Object.entries(SPEED_UP_ERROR_TEXTS))('has its own text of a speed-up for %s', (code, text) => {
    expect(speedUpErrorMessage(apiError(code))).toBe(text);
    expect(passkeyErrorMessage(apiError(code))).not.toBe(text);
  });

  it('shows the common text for every other error', () => {
    expect(speedUpErrorMessage(apiError('PaymentSpedUp'))).toBe(
      'A faster version of this transaction takes its place.',
    );
    expect(speedUpErrorMessage(apiError('toString'))).toBe(PASSKEY_ERROR_FALLBACK);
    expect(speedUpErrorMessage(new Error('no code'))).toBe(PASSKEY_ERROR_FALLBACK);
  });
});

describe('unknown codes', () => {
  it('shows the fallback and keeps a new code for the diagnostic', () => {
    expect(passkeyMessage(apiError('SomethingNew', 409))).toBe(PASSKEY_ERROR_FALLBACK);
    expect(lastUnshownErrorCode()).toBe('SomethingNew');
    expect(passkeyMessage(new WalletError('brand-new-code', 'detail'))).toBe(PASSKEY_ERROR_FALLBACK);
    expect(lastUnshownErrorCode()).toBe('brand-new-code');
  });

  it('keeps the last unshown code when a later failure has a text', () => {
    passkeyMessage(apiError('SomethingNew'));
    passkeyMessage(apiError('InsufficientFunds'));
    expect(lastUnshownErrorCode()).toBe('SomethingNew');
    resetUnshownErrorCode();
    expect(lastUnshownErrorCode()).toBeUndefined();
  });

  it('does not take a property of every object for a code', () => {
    for (const code of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) {
      expect(passkeyMessage({ code })).toBe(PASSKEY_ERROR_FALLBACK);
      expect(lastUnshownErrorCode()).toBe(code);
    }
    expect(passkeyMessage({ name: 'constructor', message: 'x' })).toBe(PASSKEY_ERROR_FALLBACK);
  });

  it('ignores an empty code', () => {
    expect(passkeyMessage(new ApiException(503, 'Service Unavailable', ''))).toBe(PASSKEY_ERROR_UNREACHABLE);
  });
});

describe('wrapped errors', () => {
  const signed = {};

  it('reads the code of the error an app error wraps', () => {
    const wrapped = new Error('outer', { cause: apiError('DestinationWrongNetwork') });
    expect(passkeyMessage(wrapped)).toBe(PASSKEY_ERROR_WRONG_NETWORK);
    expect(passkeyMessage({ body: { code: 'InsufficientFunds' } })).toBe(PASSKEY_ERROR_FUNDS);
    expect(passkeyMessage({ data: { error: { response: { statusCode: 0 } } } })).toBe(PASSKEY_ERROR_UNREACHABLE);
  });

  it('says that the quote of a payment request ended, also as the final refusal of a submit', () => {
    const ended = apiError('OpenCryptoPayExpired', 410);
    const refused = new BitcoinSubmitError('submit-refused', 'refused', signed, signed, { cause: ended });
    expect(passkeyMessage(ended)).toBe('This offer has run out. Nothing was paid.');
    expect(passkeyMessage(refused)).toBe('This offer has run out. Nothing was paid.');
  });

  it('takes the refusal under submit-refused', () => {
    const refused = new BitcoinSubmitError('submit-refused', 'refused', signed, signed, {
      cause: apiError('PrepareExpired', 410),
    });
    expect(passkeyMessage(refused)).toBe(PASSKEY_ERROR_PREPARE_ENDED);
    const plain = new BitcoinSubmitError('submit-refused', 'refused', signed, signed, {
      cause: apiError('BadRequest'),
    });
    expect(passkeyMessage(plain)).toBe(PASSKEY_ERROR_NOT_SENT);
    expect(passkeyMessage(new WalletError('submit-refused'))).toBe(PASSKEY_ERROR_NOT_SENT);
    // The device signed already: the text must not say that nothing was signed.
    const mismatch = new BitcoinSubmitError('submit-refused', 'refused', signed, signed, {
      cause: apiError('TransactionMismatch', 422),
    });
    expect(passkeyMessage(mismatch)).toBe(PASSKEY_ERROR_NOT_SENT);
    expect(passkeyMessage(new WalletError('txid-mismatch'))).toBe(PASSKEY_ERROR_NOT_SENT);
    expect(PASSKEY_ERROR_NOT_SENT).not.toMatch(/signed/);
  });

  it('names the code a caller branches on', () => {
    expect(passkeyErrorCode(apiError('InsufficientFunds', 422))).toBe('InsufficientFunds');
    const refused = new BitcoinSubmitError('submit-refused', 'refused', signed, signed, {
      cause: apiError('PrepareExpired', 410),
    });
    expect(passkeyErrorCode(refused)).toBe('PrepareExpired');
    expect(passkeyErrorCode(new WalletError('submit-refused'))).toBe('submit-refused');
    expect(passkeyErrorCode({ code: 'SomethingNew', cause: { code: 'OtherNew' } })).toBe('SomethingNew');
    expect(passkeyErrorCode(new ApiException(0, 'Network error'))).toBeUndefined();
    expect(passkeyErrorCode('nope')).toBeUndefined();
    expect(lastUnshownErrorCode()).toBeUndefined();
  });

  it('never says nothing was sent when the outcome of a submit is unknown', () => {
    const unknown = new BitcoinSubmitError('submit-unknown', 'lost', signed, signed, {
      cause: new ApiException(0, 'Network error: Failed to fetch'),
    });
    expect(passkeyMessage(unknown)).toBe(PASSKEY_ERROR_OUTCOME_UNKNOWN);
    const expired = new BitcoinSubmitError('submit-unknown', 'lost', signed, signed, {
      cause: apiError('PrepareExpired', 410),
    });
    expect(passkeyMessage(expired)).toBe(PASSKEY_ERROR_OUTCOME_UNKNOWN);
  });

  // BitcoinConfirmationError of DFXswiss/packages#451: the second confirmation of a signed payment failed (`cause`).
  it('says why the second confirmation of a payment failed', () => {
    const failed = (cause: unknown) => new WalletError('confirmation-failed', 'not confirmed again', { cause });
    // The gate's failures carry a text and no code.
    for (const text of [
      'Not confirmed with your passkey. Nothing was sent.',
      'Your passkey could not confirm this. Nothing was sent. Please try again.',
      PASSKEY_ERROR_PASSWORD_CONFIRMATION_UNAVAILABLE,
    ]) {
      expect(passkeyErrorMessage(failed(new Error(text)))).toBe(text);
    }
    // wallet-api's or the package's code below it wins when it has a text.
    expect(passkeyErrorMessage(failed(apiError('SessionInvalid', 401)))).toBe(PASSKEY_ERROR_SESSION);
    expect(passkeyErrorMessage(failed(apiError('PrepareAlreadySubmitted', 409)))).toBe(
      'This payment was already submitted. Please check its status before you pay again.',
    );
    // An address of the payment is not synced, or the chain data is not current (DFXswiss/wallet-api#430): never a
    // failure of the passkey.
    expect(passkeyErrorMessage(failed(apiError('AccountSyncPending', 409)))).toBe(PASSKEY_ERROR_SYNCING);
    expect(passkeyErrorMessage(failed(apiError('ChainSyncStale', 503)))).toBe(PASSKEY_ERROR_SYNCING);
    expect(passkeyErrorMessage(failed(apiError('TooManyAddresses', 409)))).toBe(
      'The service cannot follow more addresses for this wallet right now. Please try again later.',
    );
    // The closed password prompt of an e-mail session: never that a payment was cancelled.
    for (const code of ['confirmation-cancelled', 'send-cancelled']) {
      expect(passkeyErrorMessage(failed(new WalletError(code)))).toBe(PASSKEY_ERROR_PASSWORD_CONFIRMATION_CANCELLED);
    }
    expect(passkeyErrorMessage(new WalletError('send-cancelled'))).not.toBe(
      PASSKEY_ERROR_PASSWORD_CONFIRMATION_CANCELLED,
    );
    // Nothing known below it: the general text of a failed confirmation, which names no passkey for any session.
    const unknown = failed(new Error('internal detail'));
    expect(passkeyErrorMessage(unknown)).toBe(PASSKEY_ERROR_PASSWORD_CONFIRMATION_FAILED);
    markPasswordConfirmation(unknown);
    expect(passkeyErrorMessage(unknown)).toBe(PASSKEY_ERROR_PASSWORD_CONFIRMATION_FAILED);
    expect(lastUnshownErrorCode()).toBeUndefined();
  });

  // DFXswiss/wallet-api#430, src/common/wallet-error-catalog.ts: the reason decides between waiting and the ways on.
  it('says that exactly this payment was already sent, only with the reason alreadySent', () => {
    const sentence =
      'This payment is already on its way, so it is not sent a second time. If it is not confirmed yet, you can speed it up or cancel it where the wallet offers this.';
    const sent = Object.assign(apiError('PaymentUnresolved', 409), { reason: 'alreadySent' });
    for (const error of [sent, { cause: sent }, new WalletError('confirmation-failed', 'x', { cause: sent })]) {
      expect(passkeyErrorMessage(error)).toBe(sentence);
      expect(speedUpErrorMessage(error)).toBe(sentence);
      expect(passkeyErrorCode(error)).toBe('PaymentUnresolved');
    }
    const waiting =
      'Another payment from your account is still being sent. Please wait until it is sent or has failed.';
    expect(passkeyErrorMessage(apiError('PaymentUnresolved', 409))).toBe(waiting);
    // The reason of another code decides nothing.
    const other = Object.assign(apiError('InsufficientFunds', 422), { reason: 'alreadySent' });
    expect(passkeyErrorMessage(other)).toBe(passkeyErrorMessage(apiError('InsufficientFunds', 422)));
  });

  it('says that the network refuses a payment it had taken, only with the reason refusedAfterSent', () => {
    const sentence =
      'The Bitcoin network had accepted this payment and now refuses it. It may still be confirmed. Please check your history and your balance before you pay again.';
    const sent = Object.assign(apiError('BroadcastRejected', 422), { reason: 'refusedAfterSent' });
    for (const error of [sent, new WalletError('confirmation-failed', 'x', { cause: sent })]) {
      expect(passkeyErrorMessage(error)).toBe(sentence);
      expect(passkeyErrorCode(error)).toBe('BroadcastRejected');
    }
    expect(passkeyErrorMessage(apiError('BroadcastRejected', 422))).toBe(
      'The payment was not sent. Please start it again.',
    );
    // The reason of another code decides nothing.
    const other = Object.assign(apiError('InsufficientFunds', 422), { reason: 'refusedAfterSent' });
    expect(passkeyErrorMessage(other)).toBe(passkeyErrorMessage(apiError('InsufficientFunds', 422)));
  });

  it("takes wallet-api's answer under passkey-refused", () => {
    // PasskeyRefusedError of the wallet package keeps wallet-api's answer as `refusal`.
    const refusedWith = (code: string, statusCode: number) =>
      Object.assign(new WalletError('passkey-refused', code), { refusal: { statusCode, code, message: code } });
    expect(passkeyMessage(refusedWith('PasskeyCredentialNotFound', 404))).toBe(PASSKEY_ERROR_UNKNOWN_PASSKEY);
    expect(passkeyMessage(refusedWith('PasskeyCredentialRevoked', 401))).toBe(
      'This passkey was blocked. Log in with another passkey of this wallet.',
    );
    expect(passkeyErrorCode(refusedWith('PasskeyCredentialNotFound', 404))).toBe('PasskeyCredentialNotFound');
    expect(passkeyMessage(new WalletError('passkey-refused'))).toBe(
      'This passkey was blocked. Log in with another passkey of this wallet.',
    );
  });

  it("takes wallet-api's reason under evm-payment-refused", () => {
    // EvmPaymentRefusedError of the wallet package keeps the reason as `refusal`; null when wallet-api names none.
    const refusedWith = (refusal: { code: string } | null) =>
      Object.assign(new WalletError('evm-payment-refused', 'refused'), { refusal });
    expect(passkeyMessage(refusedWith({ code: 'WouldRevert' }))).toBe(PASSKEY_ERROR_EVM_WOULD_REVERT);
    expect(passkeyMessage(refusedWith({ code: 'InsufficientFundsForFee' }))).toBe(PASSKEY_ERROR_EVM_FEE_FUNDS);
    expect(passkeyMessage(refusedWith({ code: 'InsufficientFunds' }))).toBe(PASSKEY_ERROR_FUNDS);
    expect(passkeyMessage(refusedWith({ code: 'SomethingNew' }))).toBe(PASSKEY_ERROR_EVM_REFUSED);
    expect(passkeyMessage(refusedWith(null))).toBe(PASSKEY_ERROR_EVM_REFUSED);
  });

  it('takes the answer under provider-unavailable', () => {
    const provider = new WalletError('provider-unavailable', 'down', { cause: apiError('ChainSyncStale', 503) });
    expect(passkeyMessage(provider)).toBe(PASSKEY_ERROR_SYNCING);
    expect(passkeyMessage(new WalletError('provider-unavailable', 'down', { cause: new Error('x') }))).toBe(
      PASSKEY_ERROR_UNREACHABLE,
    );
  });

  it('stops at a self-referencing error', () => {
    const loop: Record<string, unknown> = { message: 'loop' };
    loop.cause = loop;
    expect(passkeyMessage(loop)).toBe(PASSKEY_ERROR_FALLBACK);
    const deep = { cause: { cause: { cause: { cause: { code: 'InsufficientFunds' } } } } };
    expect(passkeyMessage(deep)).toBe(PASSKEY_ERROR_FALLBACK);
  });

  it('reads a passkey error and a DOMException by name', () => {
    expect(passkeyMessage(new PasskeyError('ceremony-cancelled', 'x'))).toBe(PASSKEY_ERROR_NOT_CONFIRMED);
    expect(passkeyMessage(new DOMException('denied', 'NotAllowedError'))).toBe(PASSKEY_ERROR_NOT_CONFIRMED);
  });

  // A passkey whose answer wallet-api cannot verify (the key of another passkey under this credential id, or a
  // challenge that ran out): its own sentence, not the general one, and nothing for the next diagnostic.
  it('names an assertion wallet-api could not verify (ChallengeInvalid), also inside a send failure', () => {
    resetUnshownErrorCode();
    const refused = { statusCode: 400, code: 'ChallengeInvalid', message: 'ChallengeInvalid' };
    expect(passkeyMessage(refused)).toBe(PASSKEY_ERROR_NOT_VERIFIED);
    expect(passkeyErrorMessage({ code: 'ChallengeInvalid' })).toBe(PASSKEY_ERROR_NOT_VERIFIED);
    // As the Spark send of the package hands it on (`code` of the failure), and wrapped by a call without a code.
    expect(passkeyErrorMessage({ cause: refused })).toBe(PASSKEY_ERROR_NOT_VERIFIED);
    expect(PASSKEY_ERROR_NOT_VERIFIED).not.toBe(PASSKEY_ERROR_FALLBACK);
    expect(lastUnshownErrorCode()).toBeUndefined();
  });
});

describe('texts', () => {
  it('repeats the texts of the other wallet modules exactly', () => {
    expect(PASSKEY_ERROR_PRF).toBe(PASSKEY_PRF_UNSUPPORTED);
    expect(PASSKEY_ERROR_SEED_MISMATCH).toBe(PASSKEY_SEED_MISMATCH);
    expect(PASSKEY_ERROR_UNKNOWN_PASSKEY).toBe(PASSKEY_UNKNOWN_HEADING);
    expect(PASSKEY_ERROR_PLATFORM).toBe(PASSKEY_PLATFORM_BLOCK);
    expect(PASSKEY_ERROR_WRONG_HOST).toBe(PASSKEY_WRONG_HOST);
    expect(PASSKEY_ERROR_IN_APP).toBe(PASSKEY_IN_APP_HEADING);
    expect(PASSKEY_ERROR_WALLET_NAME).toBe(PASSKEY_WALLET_NAME_REJECTED);
    expect(PASSKEY_APP_ERROR_TEXTS).toContain(PASSKEY_SEED_MISMATCH);
    expect(PASSKEY_ERROR_DESTINATION).not.toBe(PASSKEY_ERROR_WRONG_NETWORK);
  });

  // These modules import the SDKs at load, which this Jest setup does not transform, so the test reads their
  // sources: each text stands there exactly as this module repeats it.
  const SOURCES: [string, string[]][] = [
    ['../passkey-frame-note.tsx', [PASSKEY_ERROR_FRAMED]],
    ['connect-passkey.tsx', [PASSKEY_ERROR_DID_NOT_UNLOCK]],
    [
      'passkey-send-review.ts',
      [
        PASSKEY_ERROR_PAYMENT_MISMATCH,
        'The network fee rate of this payment is above the current fast rate.',
        'The network fee of this payment is too high for its amount.',
        'The prepared payment pays to an address type this wallet cannot size.',
      ],
    ],
    [
      'passkey-dfx-account.ts',
      [PASSKEY_ERROR_LOGIN_MISMATCH, 'The DFX session does not belong to this wallet. Nothing was signed.'],
    ],
    [
      'passkey-bitcoin.ts',
      [
        'The receive address is not known yet. Please try again in a few seconds.',
        'This wallet could not be loaded. Please try again.',
      ],
    ],
    [
      'passkey-payment.ts',
      [
        'Open your DFX Web Wallet first.',
        'Another payment from your account is still being sent. Please wait until it is sent or has failed.',
      ],
    ],
    [
      'passkey-password.tsx',
      [
        'This password is not correct.',
        'The password needs at least {{min}} characters.',
        'Too many attempts. Please wait a while and try again.',
      ],
    ],
    [
      'passkey-transaction-gate.ts',
      [
        'Not confirmed with your passkey. Nothing was sent.',
        'Your passkey could not confirm this. Nothing was sent. Please try again.',
        'Nothing was sent. To confirm payments, sign out and open your wallet again with your passkey.',
      ],
    ],
    // The password gate of an e-mail session while the state of the switch cannot be read (emailTransactionGate).
    ['wallet-client.ts', [PASSKEY_ERROR_PASSWORD_CONFIRMATION_UNAVAILABLE]],
  ];

  it.each(SOURCES)('repeats the texts of %s exactly', (file, texts) => {
    const source = readFileSync(join(__dirname, '../components/home/wallet', file), 'utf8');
    for (const text of texts) expect(source).toContain(`'${text}'`);
  });

  // This module may not import src/hardware/ (the wallet client rule), so it repeats the sentences of the device.
  it('repeats every sentence of a device error exactly', () => {
    expect(PASSKEY_DEVICE_ERROR_TEXTS).toEqual(Object.values(DEVICE_ERROR_TEXT));
  });

  it('lists every text the wallet modules throw themselves', () => {
    const thrown = SOURCES.filter(([file]) => !['../passkey-frame-note.tsx', 'connect-passkey.tsx'].includes(file))
      .flatMap(([, texts]) => texts)
      .concat(
        PASSKEY_SEED_MISMATCH,
        PASSKEY_ERROR_FOREIGN_DEVICE,
        PASSKEY_MULTISIG_ERROR_TEXTS,
        Object.values(DEVICE_ERROR_TEXT),
      );
    expect([...PASSKEY_APP_ERROR_TEXTS].sort()).toEqual(thrown.sort());
  });

  // Add wallet offers recovery words (WalletManagement.addSeed): each refusal of normalizeImportMnemonic has a text.
  it.each([
    ['mnemonic-unknown-word', 'These recovery words are not valid. Check every word and its order.'],
    ['mnemonic-checksum', 'These recovery words are not valid. Check every word and its order.'],
    ['mnemonic-word-count', 'Enter 12, 15, 18, 21 or 24 recovery words.'],
    ['mnemonic-electrum', 'These are Electrum recovery words. Only recovery words of a BIP-39 wallet can be added.'],
    ['mnemonic-empty', 'Enter the recovery words.'],
  ])('has a text for the recovery words code %s', (code, text) => {
    expect(WALLET_PACKAGE_ERROR_TEXTS[code]).toBe(text);
    expect(passkeyErrorText({ code })).toBe(text);
  });

  it('translates every text in German, French and Italian', () => {
    const texts = new Set<string>([
      PASSKEY_ERROR_FALLBACK,
      ...PASSKEY_APP_ERROR_TEXTS,
      ...Object.values(WALLET_API_ERROR_TEXTS).filter((text): text is string => text !== null),
      ...Object.values(WALLET_PACKAGE_ERROR_TEXTS).filter((text): text is string => text !== null),
    ]);
    for (const messages of [de['screens/home'], fr['screens/home'], italian['screens/home']]) {
      const home = messages as Record<string, string>;
      for (const text of texts) {
        expect([text, typeof home[text]]).toEqual([text, 'string']);
        expect(home[text].trim()).not.toBe('');
        expect(home[text]).not.toBe(text);
      }
    }
  });

  it('says the bitcoin is safe in the general sentence', () => {
    expect((de['screens/home'] as Record<string, string>)[PASSKEY_ERROR_FALLBACK]).toBe(
      'Etwas ist schiefgelaufen. Dein Bitcoin ist sicher. Bitte versuche es erneut.',
    );
  });
});
