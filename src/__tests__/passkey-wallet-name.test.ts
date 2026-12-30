import {
  defaultPasskeyWalletName,
  normalizePasskeyWalletName,
  PASSKEY_WALLET_NAME_CONTROL,
  PASSKEY_WALLET_NAME_EMPTY,
  PASSKEY_WALLET_NAME_MAX,
  PASSKEY_WALLET_NAME_MAX_BYTES,
  PASSKEY_WALLET_NAME_TOO_LONG,
  PASSKEY_WALLET_NAME_TOO_MANY_BYTES,
  passkeyWalletNameError,
  passkeyWalletNameRejected,
} from '../components/home/wallet/passkey-wallet-name';

describe('passkey wallet name', () => {
  it('builds the default name from the local date and time with padded fields', () => {
    expect(defaultPasskeyWalletName(new Date(2026, 0, 5, 7, 3))).toBe('DFX Web Wallet 2026-01-05 07:03');
    expect(defaultPasskeyWalletName(new Date(2026, 10, 28, 23, 59))).toBe('DFX Web Wallet 2026-11-28 23:59');
  });

  it('trims the name', () => {
    expect(normalizePasskeyWalletName('  Savings \n')).toBe('Savings');
  });

  it('accepts 1 to 64 code points of at most 64 UTF-8 bytes after trimming', () => {
    expect(PASSKEY_WALLET_NAME_MAX).toBe(64);
    expect(PASSKEY_WALLET_NAME_MAX_BYTES).toBe(64);
    expect(passkeyWalletNameError('A')).toBeUndefined();
    expect(passkeyWalletNameError(` ${'x'.repeat(64)} `)).toBeUndefined();
    expect(passkeyWalletNameError('Zürich wallet')).toBeUndefined();
    // 2-, 3- and 4-byte code points right at the byte limit.
    expect(passkeyWalletNameError('ü'.repeat(32))).toBeUndefined();
    expect(passkeyWalletNameError(`${'€'.repeat(21)}x`)).toBeUndefined();
    expect(passkeyWalletNameError('🙂'.repeat(16))).toBeUndefined();
  });

  it('rejects a name of 64 code points or fewer that takes more than 64 UTF-8 bytes', () => {
    expect(passkeyWalletNameError('ü'.repeat(33))).toBe(PASSKEY_WALLET_NAME_TOO_MANY_BYTES);
    expect(passkeyWalletNameError('€'.repeat(22))).toBe(PASSKEY_WALLET_NAME_TOO_MANY_BYTES);
    expect(passkeyWalletNameError('🙂'.repeat(17))).toBe(PASSKEY_WALLET_NAME_TOO_MANY_BYTES);
    expect(passkeyWalletNameError('🙂'.repeat(64))).toBe(PASSKEY_WALLET_NAME_TOO_MANY_BYTES);
    // A lone surrogate counts like the U+FFFD it is encoded as.
    expect(passkeyWalletNameError(`${'x'.repeat(62)}\ud800`)).toBe(PASSKEY_WALLET_NAME_TOO_MANY_BYTES);
    expect(passkeyWalletNameError(`${'x'.repeat(61)}\ud800`)).toBeUndefined();
    // The code point limit is checked first.
    expect(passkeyWalletNameError('ü'.repeat(65))).toBe(PASSKEY_WALLET_NAME_TOO_LONG);
  });

  it('rejects an empty, too long or control-character name', () => {
    expect(passkeyWalletNameError('')).toBe(PASSKEY_WALLET_NAME_EMPTY);
    expect(passkeyWalletNameError(' \t ')).toBe(PASSKEY_WALLET_NAME_EMPTY);
    expect(passkeyWalletNameError('x'.repeat(65))).toBe(PASSKEY_WALLET_NAME_TOO_LONG);
    expect(passkeyWalletNameError('a\u0000b')).toBe(PASSKEY_WALLET_NAME_CONTROL);
    expect(passkeyWalletNameError('a\u001fb')).toBe(PASSKEY_WALLET_NAME_CONTROL);
    expect(passkeyWalletNameError('a\u007fb')).toBe(PASSKEY_WALLET_NAME_CONTROL);
    expect(passkeyWalletNameError('a\u009fb')).toBe(PASSKEY_WALLET_NAME_CONTROL);
    expect(passkeyWalletNameError('a b')).toBe(PASSKEY_WALLET_NAME_CONTROL);
    expect(passkeyWalletNameError('a b')).toBe(PASSKEY_WALLET_NAME_CONTROL);
    expect(passkeyWalletNameError('a‮b')).toBe(PASSKEY_WALLET_NAME_CONTROL);
    expect(passkeyWalletNameError('a⁦b')).toBe(PASSKEY_WALLET_NAME_CONTROL);
    expect(passkeyWalletNameError(`${'x'.repeat(70)}\u0001`)).toBe(PASSKEY_WALLET_NAME_CONTROL);
    expect(passkeyWalletNameError('a‎b')).toBe(PASSKEY_WALLET_NAME_CONTROL);
    expect(passkeyWalletNameError('a‏b')).toBe(PASSKEY_WALLET_NAME_CONTROL);
    expect(passkeyWalletNameError('a؜b')).toBe(PASSKEY_WALLET_NAME_CONTROL);
  });

  it('recognizes the invalid-name error of the wallet package by its code', () => {
    expect(passkeyWalletNameRejected({ code: 'invalid-wallet-name' })).toBe(true);
    expect(passkeyWalletNameRejected({ code: 'WALLET_NAME_INVALID' })).toBe(true);
    expect(passkeyWalletNameRejected(Object.assign(new Error('x'), { code: 'InvalidWalletName' }))).toBe(true);
    expect(passkeyWalletNameRejected({ code: 'wallet name invalid' })).toBe(true);
    expect(passkeyWalletNameRejected({ code: 'ceremony-cancelled' })).toBe(false);
    expect(passkeyWalletNameRejected({ code: 42 })).toBe(false);
    expect(passkeyWalletNameRejected({ message: 'invalid wallet name' })).toBe(false);
    expect(passkeyWalletNameRejected(new Error('invalid-wallet-name'))).toBe(false);
    expect(passkeyWalletNameRejected('invalid-wallet-name')).toBe(false);
    expect(passkeyWalletNameRejected(null)).toBe(false);
    expect(passkeyWalletNameRejected(undefined)).toBe(false);
  });

  it('keeps neighbours of the control ranges', () => {
    expect(passkeyWalletNameError('a b')).toBeUndefined();
    expect(passkeyWalletNameError('a‧b')).toBeUndefined();
    expect(passkeyWalletNameError('a b')).toBeUndefined();
    expect(passkeyWalletNameError('a⁥b')).toBeUndefined();
    expect(passkeyWalletNameError('a⁪b')).toBeUndefined();
    expect(passkeyWalletNameError('a‍b')).toBeUndefined();
    expect(passkeyWalletNameError('a؛b')).toBeUndefined();
  });
});
