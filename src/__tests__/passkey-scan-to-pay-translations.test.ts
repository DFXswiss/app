import de from '../translations/languages/de.json';
import fr from '../translations/languages/fr.json';
import italian from '../translations/languages/it.json';
import {
  PASSKEY_ERROR_LNURL_MISMATCH,
  PASSKEY_ERROR_LNURL_UNREACHABLE,
  PASSKEY_ERROR_LOOKUP_CONFLICT,
  PASSKEY_ERROR_SEND_SIGNED,
  PASSKEY_ERROR_SEND_UNBOUND,
  PASSKEY_ERROR_LOOKUP_FAILED,
  PASSKEY_ERROR_LOOKUP_NOT_FOUND,
  PASSKEY_ERROR_LOOKUP_NOT_READY,
  PASSKEY_ERROR_LOOKUP_RATE_LIMITED,
  PASSKEY_ERROR_LOOKUP_TOO_MANY,
  WALLET_API_ERROR_TEXTS,
  WALLET_PACKAGE_ERROR_TEXTS,
} from '../components/home/wallet/passkey-error-text';
import {
  SPARK_LOOKUP_AMOUNT_HINT,
  SPARK_LOOKUP_FAILED,
  SPARK_LOOKUP_FAILURE_TEXTS,
  SPARK_LOOKUP_LOOKING,
  SPARK_LOOKUP_LOOKING_HINT,
  SPARK_LOOKUP_NEW_AMOUNT,
  SPARK_LOOKUP_OTHER,
  SPARK_LOOKUP_OTHER_AMOUNT,
  SPARK_LOOKUP_RECEIVER,
  SPARK_LOOKUP_SLOW,
  SPARK_LOOKUP_SLOW_HINT,
  SPARK_LOOKUP_UNSUPPORTED,
  SPARK_LOOKUP_WAIT_MORE,
} from '../components/home/wallet/passkey-spark-lookup';
import {
  SPARK_MERCHANT_BOUND,
  SPARK_MERCHANT_EXPIRED,
  SPARK_MERCHANT_FIAT,
  SPARK_MERCHANT_PAID,
  SPARK_MERCHANT_PAYING,
  SPARK_MERCHANT_SERVER,
  SPARK_MERCHANT_VALID,
} from '../components/home/wallet/passkey-spark-merchant';
import { DESTINATION_NOT_SCANNED } from '../components/home/wallet/passkey-scanned-destination';
import {
  SPARK_OPEN_SCAN_AGAIN,
  SPARK_OPEN_SIGNED,
  SPARK_OPEN_UNBOUND,
} from '../components/home/wallet/passkey-spark-open';
import { SPARK_LOOKUP_RENEW } from '../components/home/wallet/passkey-spark-send';
import {
  SPARK_DEVICE_ADDRESS,
  SPARK_DEVICE_FETCHING_HINT,
  SPARK_DEVICE_RANGE,
  SPARK_DEVICE_UNREACHABLE,
} from '../components/home/wallet/passkey-spark-device-lnurl';

// The texts of scan to pay (a payment link, an LNURL-pay or a Lightning address): the lookup, its refusals, the sentence
// of every failure code of wallet-api's lookup, the codes of its routes and the device's check of the invoice.
const scanToPayKeys = [
  SPARK_LOOKUP_LOOKING,
  SPARK_LOOKUP_LOOKING_HINT,
  SPARK_LOOKUP_SLOW,
  SPARK_LOOKUP_SLOW_HINT,
  SPARK_LOOKUP_WAIT_MORE,
  SPARK_LOOKUP_FAILED,
  SPARK_LOOKUP_UNSUPPORTED,
  SPARK_LOOKUP_AMOUNT_HINT,
  SPARK_LOOKUP_NEW_AMOUNT,
  SPARK_LOOKUP_OTHER_AMOUNT,
  SPARK_LOOKUP_RECEIVER,
  SPARK_LOOKUP_OTHER,
  SPARK_LOOKUP_RENEW,
  ...Object.values(SPARK_LOOKUP_FAILURE_TEXTS),
  PASSKEY_ERROR_LNURL_MISMATCH,
  PASSKEY_ERROR_LNURL_UNREACHABLE,
  PASSKEY_ERROR_LOOKUP_TOO_MANY,
  PASSKEY_ERROR_LOOKUP_RATE_LIMITED,
  PASSKEY_ERROR_LOOKUP_NOT_FOUND,
  PASSKEY_ERROR_LOOKUP_NOT_READY,
  PASSKEY_ERROR_LOOKUP_FAILED,
  PASSKEY_ERROR_LOOKUP_CONFLICT,
  // Owner decision D2, reversed flow: the device fetches the invoice of a third-party server itself.
  SPARK_DEVICE_FETCHING_HINT,
  SPARK_DEVICE_RANGE,
  SPARK_DEVICE_ADDRESS,
  SPARK_DEVICE_UNREACHABLE,
  // The device pays only the destination that was scanned (security review, finding #1).
  DESTINATION_NOT_SCANNED,
  // A payment taken up again is bound to the code this device holds (security review, R1).
  SPARK_OPEN_UNBOUND,
  SPARK_OPEN_SIGNED,
  SPARK_OPEN_SCAN_AGAIN,
  PASSKEY_ERROR_SEND_UNBOUND,
];

it('translates every text of scan to pay in German, French and Italian', () => {
  expect(new Set(scanToPayKeys).size).toBe(41);
  for (const messages of [de['screens/home'], fr['screens/home'], italian['screens/home']]) {
    const home = messages as Record<string, string>;
    for (const key of scanToPayKeys) {
      expect([key, typeof home[key]]).toEqual([key, 'string']);
      expect(home[key].trim()).not.toBe('');
      expect(home[key]).toBe(home[key].trim());
      expect(home[key]).not.toBe(key);
    }
    expect(home[SPARK_DEVICE_RANGE]).toContain('{{min}}');
    expect(home[SPARK_DEVICE_RANGE]).toContain('{{max}}');
  }
});

// The texts of the merchant confirmation and of the paying and paid state. "Server" is the same word in German and
// Italian.
const merchantKeys = [
  SPARK_MERCHANT_BOUND,
  SPARK_MERCHANT_FIAT,
  SPARK_MERCHANT_VALID,
  SPARK_MERCHANT_EXPIRED,
  SPARK_MERCHANT_PAYING,
  SPARK_MERCHANT_PAID,
  SPARK_MERCHANT_SERVER,
];

it('translates every text of the merchant confirmation in German, French and Italian, with its placeholders', () => {
  expect(new Set(merchantKeys).size).toBe(7);
  for (const [language, messages] of [
    ['de', de['screens/home']],
    ['fr', fr['screens/home']],
    ['it', italian['screens/home']],
  ] as const) {
    const home = messages as Record<string, string>;
    for (const key of merchantKeys) {
      expect([key, typeof home[key]]).toEqual([key, 'string']);
      expect(home[key].trim()).not.toBe('');
      expect(home[key]).toBe(home[key].trim());
      if (!(key === SPARK_MERCHANT_SERVER && language !== 'fr')) expect(home[key]).not.toBe(key);
    }
    expect(home[SPARK_MERCHANT_VALID]).toContain('{{time}}');
    expect(home[SPARK_MERCHANT_PAYING]).toContain('{{merchant}}');
    expect(home[SPARK_MERCHANT_PAID]).toContain('{{merchant}}');
  }
});

it('gives every new code of scan to pay its sentence', () => {
  expect(WALLET_PACKAGE_ERROR_TEXTS['spark-lnurl-mismatch']).toBe(PASSKEY_ERROR_LNURL_MISMATCH);
  // Owner decision D1: the device could not ask the server of the payment request itself.
  expect(WALLET_PACKAGE_ERROR_TEXTS['spark-lnurl-unreachable']).toBe(PASSKEY_ERROR_LNURL_UNREACHABLE);
  // The device pays only the destination it read in the scanned text (security review, finding #1).
  expect(WALLET_PACKAGE_ERROR_TEXTS['spark-destination-mismatch']).toBe(DESTINATION_NOT_SCANNED);
  expect(WALLET_PACKAGE_ERROR_TEXTS['spark-send-unbound']).toBe(PASSKEY_ERROR_SEND_UNBOUND);
  // A1: a payment this device signed before is never signed again.
  expect(WALLET_PACKAGE_ERROR_TEXTS['spark-send-signed']).toBe(PASSKEY_ERROR_SEND_SIGNED);
  expect(SPARK_OPEN_SIGNED).toBe(PASSKEY_ERROR_SEND_SIGNED);
  expect({
    LnurlLookupTooMany: WALLET_API_ERROR_TEXTS.LnurlLookupTooMany,
    LnurlLookupRateLimited: WALLET_API_ERROR_TEXTS.LnurlLookupRateLimited,
    LnurlLookupNotFound: WALLET_API_ERROR_TEXTS.LnurlLookupNotFound,
    LnurlLookupNotReady: WALLET_API_ERROR_TEXTS.LnurlLookupNotReady,
    LnurlLookupFailed: WALLET_API_ERROR_TEXTS.LnurlLookupFailed,
    SparkLookupConflict: WALLET_API_ERROR_TEXTS.SparkLookupConflict,
  }).toEqual({
    LnurlLookupTooMany: PASSKEY_ERROR_LOOKUP_TOO_MANY,
    LnurlLookupRateLimited: PASSKEY_ERROR_LOOKUP_RATE_LIMITED,
    LnurlLookupNotFound: PASSKEY_ERROR_LOOKUP_NOT_FOUND,
    LnurlLookupNotReady: PASSKEY_ERROR_LOOKUP_NOT_READY,
    LnurlLookupFailed: PASSKEY_ERROR_LOOKUP_FAILED,
    SparkLookupConflict: PASSKEY_ERROR_LOOKUP_CONFLICT,
  });
});
