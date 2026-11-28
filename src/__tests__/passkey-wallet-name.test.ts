import {
  defaultPasskeyWalletName,
  normalizePasskeyWalletName,
  PASSKEY_WALLET_NAME_CONTROL,
  PASSKEY_WALLET_NAME_EMPTY,
  PASSKEY_WALLET_NAME_MAX,
  PASSKEY_WALLET_NAME_TOO_LONG,
  passkeyWalletNameError,
} from '../components/home/wallet/passkey-wallet-name';

describe('passkey wallet name', () => {
  it('builds the default name from the local date and time with padded fields', () => {
    expect(defaultPasskeyWalletName(new Date(2026, 0, 5, 7, 3))).toBe('DFX Wallet 2026-01-05 07:03');
    expect(defaultPasskeyWalletName(new Date(2026, 10, 28, 23, 59))).toBe('DFX Wallet 2026-11-28 23:59');
  });

  it('trims the name', () => {
    expect(normalizePasskeyWalletName('  Savings \n')).toBe('Savings');
  });

  it('accepts 1 to 64 code points after trimming', () => {
    expect(PASSKEY_WALLET_NAME_MAX).toBe(64);
    expect(passkeyWalletNameError('A')).toBeUndefined();
    expect(passkeyWalletNameError(` ${'x'.repeat(64)} `)).toBeUndefined();
    expect(passkeyWalletNameError('🙂'.repeat(64))).toBeUndefined();
    expect(passkeyWalletNameError('Zürich wallet')).toBeUndefined();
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
  });

  it('keeps neighbours of the control ranges', () => {
    expect(passkeyWalletNameError('a b')).toBeUndefined();
    expect(passkeyWalletNameError('a‧b')).toBeUndefined();
    expect(passkeyWalletNameError('a b')).toBeUndefined();
    expect(passkeyWalletNameError('a⁥b')).toBeUndefined();
    expect(passkeyWalletNameError('a⁪b')).toBeUndefined();
  });
});
