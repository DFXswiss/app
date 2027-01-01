import * as errors from '../components/home/wallet/passkey-error-text';
import * as view from '../components/home/wallet/passkey-open-crypto-pay';
import de from '../translations/languages/de.json';
import fr from '../translations/languages/fr.json';
import italian from '../translations/languages/it.json';

// Every text of the OpenCryptoPay view and of its codes.
const texts = [
  ...Object.entries(view)
    .filter(([name, value]) => name.startsWith('OCP_') && typeof value === 'string')
    .map(([, value]) => value as string),
  ...Object.values(view.OCP_FAILURE_TEXTS),
  errors.PASSKEY_ERROR_OPEN_CRYPTO_PAY_METHOD,
  errors.PASSKEY_ERROR_OPEN_CRYPTO_PAY_UNRESOLVED,
  errors.PASSKEY_ERROR_OPEN_CRYPTO_PAY_NOT_RECOVERABLE,
];

it('translates every text of OpenCryptoPay in German, French and Italian, with its placeholders', () => {
  expect(texts.length).toBeGreaterThan(25);
  for (const messages of [de['screens/home'], fr['screens/home'], italian['screens/home']]) {
    const home = messages as Record<string, string>;
    for (const key of texts) {
      expect([key, typeof home[key]]).toEqual([key, 'string']);
      expect(home[key].trim()).not.toBe('');
      expect(home[key]).not.toBe(key);
      expect(home[key]).not.toContain('ß');
      expect(home[key].match(/{{\w+}}/g)).toEqual(key.match(/{{\w+}}/g));
    }
  }
});

it('gives every code of the OpenCryptoPay routes and of the package its sentence', () => {
  expect(errors.WALLET_API_ERROR_TEXTS).toMatchObject({
    OpenCryptoPayNotFound: errors.PASSKEY_ERROR_LOOKUP_NOT_FOUND,
    OpenCryptoPayNotReady: errors.PASSKEY_ERROR_LOOKUP_NOT_READY,
    OpenCryptoPayMethodUnavailable: errors.PASSKEY_ERROR_OPEN_CRYPTO_PAY_METHOD,
    OpenCryptoPayUnresolved: errors.PASSKEY_ERROR_OPEN_CRYPTO_PAY_UNRESOLVED,
    OpenCryptoPayNotRecoverable: errors.PASSKEY_ERROR_OPEN_CRYPTO_PAY_NOT_RECOVERABLE,
    OpenCryptoPayExpired: errors.PASSKEY_ERROR_OPEN_CRYPTO_PAY_EXPIRED,
    OpenCryptoPayRateLimited: errors.PASSKEY_ERROR_LOOKUP_RATE_LIMITED,
  });
  expect(errors.WALLET_PACKAGE_ERROR_TEXTS).toMatchObject({
    'open-crypto-pay-not-ready': errors.PASSKEY_ERROR_LOOKUP_NOT_READY,
    'open-crypto-pay-mismatch': errors.PASSKEY_ERROR_PAYMENT_MISMATCH,
    'open-crypto-pay-outcome': errors.PASSKEY_ERROR_OUTCOME_UNKNOWN,
  });
});
