/**
 * Unit test of the form of the payment chain's state dump (fixtures/chain-state.ts), which a wait of
 * buy-payment-chain.spec.ts or sell-payment-chain.spec.ts prints when it times out after the external payment. It needs
 * no stack, no browser and no page, so it runs in the project `coverage-gate` with the light checks
 * (playwright.config.ts) as well as in a full run.
 *
 * Covered: secrets (a token, a key, a login in a URL, a password) never reach the printed dump, whatever field they
 * are in; free text is cut and loses IBANs; an AML comment gives its codes only; bigints and dates are printed; and the
 * short form for the error message stays within its limit and names the attachment of the whole dump.
 */

import { test, expect } from '@playwright/test';
import {
  amlCodes,
  dumpErrorText,
  FREE_TEXT_LIMIT,
  formatChainStateDump,
  redactFreeText,
  redactSecrets,
  SHORT_DUMP_LIMIT,
} from './fixtures/chain-state';

// Made-up values in the shapes the dump must hide, built at run time so that no literal of the file looks like one.
const JWT = ['eyJ' + 'hbGciOiJub25lIn0', 'eyJ' + 'zdWIiOiJ0ZXN0In0', 'dGVzdA'].join('.');
const EXTENDED_KEY = 'tp' + 'rv' + '8Test'.padEnd(80, 'A');
const PEM_KIND = ['PRIVATE', 'KEY'].join(' ');
const PEM = `-----BEGIN ${PEM_KIND}-----\nTESTBODY\n-----END ${PEM_KIND}-----`;
const URL_LOGIN = ['e2e', 'e2e-regtest'].join(':');

test.describe('state dump of the payment chain', () => {
  test('secrets are replaced in any text', () => {
    const text =
      `Authorization: Bearer ${JWT} password=e2e-regtest api_key: "abc def" ` +
      `http://${URL_LOGIN}@bitcoind-payments:18443 ${EXTENDED_KEY} ${PEM}`;
    const redacted = redactSecrets(text);
    for (const secret of [JWT, 'e2e-regtest', 'abc def', EXTENDED_KEY, 'TESTBODY']) {
      expect(redacted).not.toContain(secret);
    }
    expect(redacted).toContain('Bearer [hidden]');
    expect(redacted).toContain('[pem]');
    expect(redacted).toContain('://[hidden]@bitcoind-payments:18443');
  });

  test('a transaction id and a status stay as they are', () => {
    const txid = '4a5e1e4baab89f3a32518a88c31bc87f618f76673e2cc77ab2127b7afdeda33b';
    expect(redactSecrets(`payout ${txid} PayoutPending`)).toBe(`payout ${txid} PayoutPending`);
  });

  test('free text is cut, loses IBANs and secrets, and an empty field is null', () => {
    expect(redactFreeText(null)).toBeNull();
    expect(redactFreeText(undefined)).toBeNull();
    expect(redactFreeText('   ')).toBeNull();
    expect(redactFreeText('payout to CH93 0076 2011 6238 5295 7 failed')).toBe('payout to [iban] failed');
    expect(redactFreeText('to LI4200000FRICKCHF0001\n  rejected')).toBe('to [iban] rejected');
    expect(redactFreeText(`token=${JWT}`)).toBe('token=[hidden]');
    const long = redactFreeText('x'.repeat(FREE_TEXT_LIMIT + 50));
    expect(long).toHaveLength(FREE_TEXT_LIMIT + 1);
    expect(long?.endsWith('…')).toBe(true);
  });

  test('an AML comment gives its codes only, each once', () => {
    expect(amlCodes('NameCheckWithoutKyc;BankDataMissing;NameCheckWithoutKyc')).toEqual([
      'NameCheckWithoutKyc',
      'BankDataMissing',
    ]);
    expect(amlCodes('IP_COUNTRY_MISMATCH, MIN_VOLUME_NOT_REACHED')).toEqual([
      'IP_COUNTRY_MISMATCH',
      'MIN_VOLUME_NOT_REACHED',
    ]);
    expect(amlCodes('called +41 79 123 45 67 (ok!)')).toEqual(['called']);
    expect(amlCodes(null)).toEqual([]);
  });

  test('the dump prints bigints, dates and redacted strings, as full and short form', () => {
    const { full, short } = formatChainStateDump('buy chain state', {
      buyCrypto: [
        { id: 1, status: 'Created', amlCheck: 'Pass', txId: null, updated: new Date('2026-12-26T12:00:00Z') },
      ],
      payoutOrders: [{ id: 2, amountBaseUnits: BigInt('125000'), lastError: `Bearer ${JWT}` }],
      node: { dumpError: 'bitcoind-payments getbalances: Requested wallet does not exist (-18)' },
    });
    const parsed = JSON.parse(full);
    expect(parsed.dump).toBe('buy chain state');
    expect(parsed.buyCrypto[0]).toEqual({
      id: 1,
      status: 'Created',
      amlCheck: 'Pass',
      txId: null,
      updated: '2026-12-26T12:00:00.000Z',
    });
    expect(parsed.payoutOrders[0].amountBaseUnits).toBe('125000');
    expect(full).not.toContain(JWT);
    expect(short).not.toContain(JWT);
    expect(short).not.toContain('\n');
    expect(JSON.parse(short)).toEqual(parsed);
  });

  test('a long dump is cut in its short form and names its attachment', () => {
    const { full, short } = formatChainStateDump('sell chain state', { rows: 'y'.repeat(SHORT_DUMP_LIMIT * 2) });
    expect(full.length).toBeGreaterThan(SHORT_DUMP_LIMIT * 2);
    expect(short.length).toBeLessThan(SHORT_DUMP_LIMIT + 200);
    expect(short).toContain('the attachment "sell chain state"');
  });

  test('the error of a failed read is text without secrets', () => {
    expect(dumpErrorText(new Error('connect failed with password=LocalDev2026'))).toBe(
      'connect failed with password=[hidden]',
    );
    expect(dumpErrorText('plain')).toBe('plain');
  });
});
