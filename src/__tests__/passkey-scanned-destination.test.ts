import type { WalletDestination } from '@dfx.swiss/core';
import {
  bindScannedDestination,
  DESTINATION_NOT_SCANNED,
  scannedInvoiceExpiresAt,
  scannedReceiver,
} from '../components/home/wallet/passkey-scanned-destination';

// Finding #1 of the security review: the device pays the destination that was scanned, not the one wallet-api names.
// The package reads the scanned text on this device (the real @dfx.swiss/wallet here) and refuses every answer of
// wallet-api that names another destination or amount.

const SPARK_A = 'spark1pgss9wdyrkavuyyv32hv5zyqqjp8d5zsrj4z2s8c5uzf6x9lg6t6qn8gdpffdh';
const BTC_A = 'bc1qqk2fea3uc4egh7y4uwlrcvm5szefwncl7qmdeh';
const BTC_B = 'bc1qq09e9qd6wsvz2zhc76svq6sjqdtuxakh6wyjxq';
const INVOICE =
  'lnbc1pvjluezsp5zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zygspp5qqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqypqdpl2pkx2ctnv5sxxmmwwd5kgetjypeh2ursdae8g6twvus8g6rfwvs8qun0dfjkxaq9qrsgq357wnc5r2ueh7ck6q93dj32dlqnls087fxdwk8qakdyafkq3yap9us6v52vjjsrvywa6rt52cm9r9zqt8r2t7mlcwspyetp5h2tztugp9lfyql';
const ADDRESS = 'alice@pay.example.com';
const ADDRESS_URL = 'https://pay.example.com/.well-known/lnurlp/alice';

const answer = (kind: string, family: string, normalized: string, change: Partial<WalletDestination> = {}) =>
  ({ kind, family, normalized, ...change }) as WalletDestination;

function refused(run: () => unknown): string | undefined {
  try {
    run();
  } catch (error) {
    return (error as { code?: string }).code;
  }
  return undefined;
}

describe('scannedInvoiceExpiresAt', () => {
  it('reads the expiry in the scanned invoice, whatever wallet-api names, and none in anything else', () => {
    const named = answer('bolt11', 'spark', INVOICE, { expiresAt: '2099-01-01T00:00:00.000Z' });
    // Made at 1496314658 (BOLT #11 test vector), without an expiry field: one hour.
    expect(scannedInvoiceExpiresAt(bindScannedDestination(INVOICE, named).paid)).toBe((1496314658 + 3600) * 1000);
    const spark = bindScannedDestination(SPARK_A, answer('sparkAddress', 'spark', SPARK_A)).paid;
    expect(scannedInvoiceExpiresAt(spark)).toBeUndefined();
    expect(scannedInvoiceExpiresAt(undefined)).toBeUndefined();
  });
});

describe('bindScannedDestination', () => {
  it("accepts wallet-api's answer only when it names what the device read, and answers the device's read", () => {
    expect(bindScannedDestination(SPARK_A, answer('sparkAddress', 'spark', SPARK_A)).paid).toMatchObject({
      address: SPARK_A,
    });
    expect(
      bindScannedDestination(
        `bitcoin:${BTC_A.toUpperCase()}?amount=0.0025`,
        answer('bitcoinAddress', 'bitcoin', BTC_A, { amountSats: 250000, amountSource: 'uri' }),
        'mainnet',
      ),
    ).toMatchObject({ paid: { kind: 'bitcoinAddress', address: BTC_A }, uriAmountSats: 250000 });
    expect(
      bindScannedDestination(ADDRESS, answer('lightningAddress', 'spark', ADDRESS_URL, { address: ADDRESS })).paid,
    ).toMatchObject({ resolver: 'device' });
  });

  it.each([
    [
      'scanned Spark address A, wallet-api names B',
      SPARK_A,
      answer('sparkAddress', 'spark', SPARK_A.replace(/h$/, 'q')),
    ],
    ['scanned Lightning address, wallet-api names its own invoice', ADDRESS, answer('bolt11', 'spark', INVOICE)],
    [
      'wallet-api swaps the on-chain fallback address of a BIP-21 code',
      `bitcoin:${BTC_A}?amount=0.0025&lightning=nonsense`,
      answer('bitcoinAddress', 'bitcoin', BTC_B, { amountSats: 250000, amountSource: 'uri' }),
    ],
    [
      'wallet-api names another amount than the code',
      `bitcoin:${BTC_A}?amount=0.0025`,
      answer('bitcoinAddress', 'bitcoin', BTC_A, { amountSats: 260000, amountSource: 'uri' }),
    ],
    ['scanned text the device cannot read', 'hello', answer('sparkAddress', 'spark', SPARK_A)],
  ])('refuses: %s', (_name, input, wrong) => {
    expect(refused(() => bindScannedDestination(input, wrong, 'mainnet'))).toBe('spark-destination-mismatch');
  });

  it('reads a Bitcoin address of the wallet network only, when the page names it', () => {
    const testnet = 'tb1qujdt2kky62tfu5nmjdzs0dx0suq9zhey6dgklq';
    expect(bindScannedDestination(testnet, answer('bitcoinAddress', 'bitcoin', testnet)).paid).toMatchObject({
      network: 'testnet4',
    });
    expect(
      refused(() => bindScannedDestination(testnet, answer('bitcoinAddress', 'bitcoin', testnet), 'mainnet')),
    ).toBe('spark-destination-mismatch');
  });

  it("reads a link of the local DFX API as a lookup on this page's environment (loc)", () => {
    const local = 'http://localhost:3000/v1/lnurlp/pl_1';
    expect(bindScannedDestination(local, answer('lnurlPay', 'spark', local)).paid).toMatchObject({
      resolver: 'service',
    });
  });

  it('names the refusal in a sentence', () => {
    expect(DESTINATION_NOT_SCANNED).toBe(
      'The server named another destination than the code you scanned. Nothing was paid. Please scan the code again.',
    );
  });
});

describe('scannedReceiver', () => {
  it('shows the receiver the device read in full', () => {
    expect(scannedReceiver({ kind: 'bolt11', network: 'mainnet', invoice: INVOICE })).toBe(INVOICE);
    expect(scannedReceiver({ kind: 'sparkAddress', network: 'mainnet', address: SPARK_A })).toBe(SPARK_A);
    expect(scannedReceiver({ kind: 'bitcoinAddress', network: 'mainnet', address: BTC_A })).toBe(BTC_A);
    expect(scannedReceiver({ kind: 'lightningAddress', url: ADDRESS_URL, address: ADDRESS, resolver: 'device' })).toBe(
      ADDRESS,
    );
    expect(scannedReceiver({ kind: 'lnurlPay', url: ADDRESS_URL, resolver: 'device' })).toBe(ADDRESS_URL);
  });
});
