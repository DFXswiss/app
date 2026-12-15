import {
  FEE_RATE_TOO_HIGH,
  FEE_TOO_HIGH,
  HIGHEST_FEE_RATE,
  LARGEST_OUTPUT_BYTES,
  MAX_FEE_SHARE,
  MAX_SIGNATURE_LENGTH,
  OUTPUT_TYPE_UNKNOWN,
  PAYMENT_MISMATCH,
  checkCancelFee,
  checkPaymentFee,
  compactSizeLength,
  outputScriptLength,
  sendReview,
  transactionVsize,
} from '../components/home/wallet/passkey-send-review';
import type { PreparedBitcoinSend } from '../components/home/wallet/wallet-client';

// Address shapes by output type. Only the type is read, so the program characters are placeholders.
const P2WPKH = `bcrt1q${'x'.repeat(38)}`;
const P2WSH = `bc1q${'x'.repeat(58)}`;
const P2TR = `tb1p${'x'.repeat(58)}`;
const P2PKH = '1BvBMSEYstWetqTFn5Au4m4GFg7xJaNVN2';
const P2PKH_TESTNET = 'mipcBbFg9gMiCh81Kj8tqqdgoZub1ZJRfn';
const P2SH = '3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy';

// The destination the customer entered, the own change address of the request and a third party.
const DEST = `bcrt1q${'d'.repeat(38)}`;
const CHANGE = `bcrt1q${'c'.repeat(38)}`;
const OTHER = `bcrt1q${'e'.repeat(38)}`;

interface Output {
  address?: string;
  amount: number;
}

// A verified PSBT summary with the given input amounts, outputs and fee. `feeRate` is what wallet-api
// reports in its prepare response; the device must not rely on it.
function prepared(inputs: number[], fee: number, outputs: Output[], feeRate = 3): PreparedBitcoinSend {
  return {
    prepare: { feeRate },
    summary: {
      network: 'regtest',
      inputs: inputs.map((amount, vout) => ({
        txid: 'tx',
        vout,
        amount: BigInt(amount),
        path: `m/84'/1'/0'/0/${vout}`,
      })),
      outputs: outputs.map(({ address, amount }) => ({ address, amount: BigInt(amount) })),
      fee: BigInt(fee),
    },
  } as unknown as PreparedBitcoinSend;
}

// The PSBT a correct wallet-api prepares: `amount` to the destination and the rest back to the own
// change address (no change output when nothing is left).
function payment(inputs: number[], fee: number, amount: number, destination = DEST, feeRate = 3): PreparedBitcoinSend {
  const rest = inputs.reduce((sum, value) => sum + value, 0) - fee - amount;
  const outputs: Output[] = [{ address: destination, amount }];
  if (rest > 0) outputs.push({ address: CHANGE, amount: rest });
  return prepared(inputs, fee, outputs, feeRate);
}

const request = (amount: string, destination = DEST) => ({ destination, amount, changeAddress: CHANGE });

describe('compactSizeLength', () => {
  it('takes one, three or five bytes', () => {
    expect(compactSizeLength(0)).toBe(1);
    expect(compactSizeLength(252)).toBe(1);
    expect(compactSizeLength(253)).toBe(3);
    expect(compactSizeLength(0xffff)).toBe(3);
    expect(compactSizeLength(0x10000)).toBe(5);
  });
});

describe('outputScriptLength', () => {
  it('sizes the script of every standard address type', () => {
    expect(outputScriptLength(P2WPKH)).toBe(22);
    expect(outputScriptLength(P2WPKH.toUpperCase())).toBe(22);
    expect(outputScriptLength(P2WSH)).toBe(34);
    expect(outputScriptLength(P2TR)).toBe(34);
    expect(outputScriptLength(P2PKH)).toBe(25);
    expect(outputScriptLength(P2PKH_TESTNET)).toBe(25);
    expect(outputScriptLength(P2SH)).toBe(23);
    expect(outputScriptLength('2MzQwSSnBHWHqSAqtTVQ6v47XtaisrJa1Vc')).toBe(23);
  });

  it('fails closed on an address it cannot size', () => {
    for (const address of [undefined, '', 'not-an-address', `bc1q${'x'.repeat(10)}`, `bc1z${'x'.repeat(58)}`, 'd']) {
      expect(() => outputScriptLength(address)).toThrow(OUTPUT_TYPE_UNKNOWN);
    }
  });
});

describe('transactionVsize', () => {
  it('counts a P2WPKH transaction as the network does: 10.5 + 68 per input + the outputs, rounded up', () => {
    // Overhead 10.5 vB (version, locktime, counts, segwit marker), 68 vB per P2WPKH input with a
    // 72-byte signature, 31 vB per P2WPKH output, 43 vB per P2TR or P2WSH output.
    expect(transactionVsize(1, [22])).toBe(110);
    expect(transactionVsize(1, [22, 22])).toBe(141);
    expect(transactionVsize(2, [22, 22])).toBe(209);
    expect(transactionVsize(2, [22])).toBe(178);
    expect(transactionVsize(1, [34, 22])).toBe(153);
    // P2PKH (34 vB) and P2SH (32 vB) outputs: 10.5 + 68 + 34 + 32 = 144.5.
    expect(transactionVsize(1, [25, 23])).toBe(145);
  });

  it('adds the wider count fields above 252 inputs', () => {
    // 10.5 + 2 more count bytes + 253 · 68 + 31 = 17247.5 vB.
    expect(transactionVsize(253, [22])).toBe(17248);
  });

  it('counts a given signature length, 72 bytes by default', () => {
    expect(MAX_SIGNATURE_LENGTH).toBe(72);
    expect(transactionVsize(2, [22, 22], MAX_SIGNATURE_LENGTH)).toBe(transactionVsize(2, [22, 22]));
    // A 71-byte signature saves 1 witness byte, 0.25 vB: 2 inputs, 2 outputs is 208 vB instead of 208.5 → 209.
    expect(transactionVsize(2, [22, 22], 71)).toBe(208);
    expect(transactionVsize(1, [22, 22], 71)).toBe(141);
  });
});

describe('sendReview', () => {
  it('shows destination and amount of the payment output, the own change output and the PSBT fee rate', () => {
    // 141 sats over 209 vB (2 inputs, 2 P2WPKH outputs).
    expect(sendReview(payment([10000, 5000], 141, 12000), request('12000'))).toEqual({
      destination: DEST,
      amount: '12000',
      fee: '141',
      feeRate: '0.7',
      change: '2859',
    });
  });

  it('shows everything spendable and no change for max', () => {
    // 141 sats over 178 vB (2 inputs, 1 P2WPKH output).
    expect(sendReview(prepared([10000, 5000], 141, [{ address: DEST, amount: 14859 }]), request('max'))).toEqual({
      destination: DEST,
      amount: '14859',
      fee: '141',
      feeRate: '0.8',
      change: '0',
    });
  });

  it('shows the rate the transaction pays, whatever wallet-api reports in its prepare response', () => {
    // 1410 sats over 141 vB is 10 sat/vB.
    expect(sendReview(payment([20000], 1410, 10000, DEST, 1), request('10000')).feeRate).toBe('10');
    // A P2TR destination is 12 vB larger than a P2WPKH one: 1530 sats over 153 vB is 10 sat/vB.
    expect(sendReview(payment([20000], 1530, 10000, P2TR), request('10000', P2TR)).feeRate).toBe('10');
  });

  it('matches a bech32 destination entered in capitals and shows the address the PSBT pays', () => {
    expect(sendReview(payment([20000], 141, 10000), request('10000', DEST.toUpperCase())).destination).toBe(DEST);
  });

  it('pays a base58 destination that matches exactly', () => {
    const review = sendReview(payment([20000], 145, 10000, P2PKH), request('10000', P2PKH));
    expect(review).toMatchObject({ destination: P2PKH, amount: '10000', change: '9855' });
  });

  it('tells payment and change apart when the customer pays to the own change address', () => {
    // A send to the current receive address: both outputs go to the change address.
    const self = prepared([20000], 141, [
      { address: CHANGE, amount: 14859 },
      { address: CHANGE, amount: 5000 },
    ]);
    expect(sendReview(self, request('5000', CHANGE))).toMatchObject({
      destination: CHANGE,
      amount: '5000',
      change: '14859',
    });
    const selfMax = prepared([20000], 110, [{ address: CHANGE, amount: 19890 }]);
    expect(sendReview(selfMax, request('max', CHANGE))).toMatchObject({
      destination: CHANGE,
      amount: '19890',
      change: '0',
    });
    expect(() => sendReview(self, request('6000', CHANGE))).toThrow(PAYMENT_MISMATCH);
  });

  describe('refuses a manipulated summary before anything is shown', () => {
    const inputs = [10000, 5000];
    const cases: [string, Output[], string?][] = [
      [
        'another destination',
        [
          { address: OTHER, amount: 12000 },
          { address: CHANGE, amount: 2859 },
        ],
      ],
      [
        'an extra output to a third party',
        [
          { address: DEST, amount: 12000 },
          { address: CHANGE, amount: 2359 },
          { address: OTHER, amount: 500 },
        ],
      ],
      [
        'a smaller amount',
        [
          { address: DEST, amount: 11000 },
          { address: CHANGE, amount: 3859 },
        ],
      ],
      [
        'a larger amount',
        [
          { address: DEST, amount: 13000 },
          { address: CHANGE, amount: 1859 },
        ],
      ],
      [
        'the amount split over two outputs',
        [
          { address: DEST, amount: 6000 },
          { address: DEST, amount: 6000 },
          { address: CHANGE, amount: 2859 },
        ],
      ],
      [
        'outputs that do not add up to inputs minus fee',
        [
          { address: DEST, amount: 12000 },
          { address: CHANGE, amount: 2000 },
        ],
      ],
      ['an output without an address', [{ address: DEST, amount: 12000 }, { amount: 2859 }]],
      [
        'change next to max',
        [
          { address: DEST, amount: 14000 },
          { address: CHANGE, amount: 859 },
        ],
        'max',
      ],
      ['max paid to the change address', [{ address: CHANGE, amount: 14859 }], 'max'],
      ['no output', [], 'max'],
    ];

    it.each(cases)('%s', (_name, outputs, amount = '12000') => {
      expect(() => sendReview(prepared(inputs, 141, outputs), request(amount))).toThrow(PAYMENT_MISMATCH);
    });

    it('a base58 destination in other letter case', () => {
      // Base58 is case-sensitive: a lower-cased address is another address.
      for (const address of [P2PKH, P2SH]) {
        const outputs = [
          { address: address.toLowerCase(), amount: 12000 },
          { address: CHANGE, amount: 2859 },
        ];
        expect(() => sendReview(prepared(inputs, 141, outputs), request('12000', address))).toThrow(PAYMENT_MISMATCH);
      }
    });
  });

  it('refuses an invalid amount and an output it cannot size', () => {
    expect(() => sendReview(payment([1000], 141, 500), request('1.5'))).toThrow('Invalid amount in sats');
    expect(() => sendReview(payment([1000], 141, 500, 'd'), request('500', 'd'))).toThrow(OUTPUT_TYPE_UNKNOWN);
  });
});

describe('checkPaymentFee', () => {
  const fees = { rates: { fast: 5, normal: 3, slow: 1 } };
  const input = request('10000');
  // One P2WPKH input, destination and change: 141 vB with 72-byte signatures, so `fast` allows
  // 5 × 141 = 705 sats.
  const fastFee = 5 * transactionVsize(1, [22, 22]);

  it('accepts a PSBT at a normal rate and up to the fast rate, and returns its review', () => {
    expect(checkPaymentFee(payment([20000], 141, 10000), input, fees)).toEqual({
      destination: DEST,
      amount: '10000',
      fee: '141',
      feeRate: '1',
      change: '9859',
    });
    // The review uses the same 72-byte vsize: 705 sats over 141 vB is 5 sat/vB.
    expect(fastFee).toBe(705);
    expect(checkPaymentFee(payment([20000], fastFee, 10000), input, fees).feeRate).toBe('5');
    expect(fastFee).toBeLessThanOrEqual(10000 * MAX_FEE_SHARE);
  });

  it('accepts a fee exactly at fast × transactionVsize and refuses one sat more', () => {
    expect(() => checkPaymentFee(payment([20000], fastFee, 10000), input, fees)).not.toThrow();
    expect(() => checkPaymentFee(payment([20000], fastFee + 1, 10000), input, fees)).toThrow(FEE_RATE_TOO_HIGH);
    // A fractional fast rate: 1.5 × 141 = 211.5 sats, which wallet-api charges as ceil(211.5) = 212 whole sats, so 212
    // passes and 213 does not.
    const fractional = { rates: { fast: 1.5, normal: 1, slow: 1 } };
    expect(() => checkPaymentFee(payment([20000], 212, 10000), input, fractional)).not.toThrow();
    expect(() => checkPaymentFee(payment([20000], 213, 10000), input, fractional)).toThrow(FEE_RATE_TOO_HIGH);
  });

  it('accepts the fee of a fast rate below 1 sat/vB, which wallet-api rounds up to whole sats', () => {
    // A quiet network: fast 0.2 sat/vB, 0.2 × 141 = 28.2 sats, paid as 29.
    const quiet = { rates: { fast: 0.2, normal: 0.2, slow: 0.1 } };
    const review = checkPaymentFee(payment([20000], 29, 10000), input, quiet);
    expect(review).toMatchObject({ fee: '29', feeRate: '0.2' });
    expect(() => checkPaymentFee(payment([20000], 30, 10000), input, quiet)).toThrow(FEE_RATE_TOO_HIGH);
    // The relay minimum: 0.1 × 141 = 14.1 sats, paid as 15.
    const minimum = { rates: { fast: 0.1, normal: 0.1, slow: 0.1 } };
    expect(checkPaymentFee(payment([20000], 15, 10000), input, minimum).feeRate).toBe('0.1');
    expect(() => checkPaymentFee(payment([20000], 16, 10000), input, minimum)).toThrow(FEE_RATE_TOO_HIGH);
  });

  it('accepts a sell at normal × transactionVsize when the normal rate equals the fast rate', () => {
    // Sell and swap prepare at `normal`; wallet-api prices it on the 72-byte vsize. On mainnet
    // `normal` often equals `fast`, and such a payment must still be signed.
    const equal = { rates: { fast: 5, normal: 5, slow: 1 } };
    const oneInput = equal.rates.normal * transactionVsize(1, [22, 22]);
    expect(() => checkPaymentFee(payment([20000], oneInput, 10000), input, equal)).not.toThrow();
    // Two inputs, destination and change: 5 × 209 = 1045 sats.
    const twoInputs = equal.rates.normal * transactionVsize(2, [22, 22]);
    expect(twoInputs).toBe(1045);
    expect(() => checkPaymentFee(payment([15000, 10000], twoInputs, 20000), request('20000'), equal)).not.toThrow();
  });

  it('lets the signed transaction pay slightly above the fast rate when a signature is shorter', () => {
    // Accepted at 5 × 209 = 1045 sats for two inputs. With two typical 71-byte signatures the signed
    // transaction is 0.5 vB smaller, 208 vB: 1045 ÷ 208 ≈ 5.02 sat/vB.
    const accepted = 5 * transactionVsize(2, [22, 22]);
    expect(() => checkPaymentFee(payment([15000, 10000], accepted, 20000), request('20000'), fees)).not.toThrow();
    expect(transactionVsize(2, [22, 22], 71)).toBe(208);
    expect(accepted / transactionVsize(2, [22, 22], 71)).toBeGreaterThan(fees.rates.fast);
    expect(accepted / transactionVsize(2, [22, 22], 71)).toBeLessThan(fees.rates.fast * 1.01);
  });

  it('refuses a PSBT whose own fee rate is above the fast rate while wallet-api reports a low rate', () => {
    expect(() => checkPaymentFee(payment([20000], fastFee + 1, 10000, DEST, 3), input, fees)).toThrow(
      FEE_RATE_TOO_HIGH,
    );
    // 1 BTC sell with a 0.01 BTC fee: inside MAX_FEE_SHARE, but far above the fast rate.
    expect(() => checkPaymentFee(payment([110000000], 1000000, 100000000), request('100000000'), fees)).toThrow(
      FEE_RATE_TOO_HIGH,
    );
  });

  it('allows the larger fee a P2TR destination needs at the same rate', () => {
    // 153 vB, at 5 sat/vB 765 sats: above 5 × 141, but exactly the cap here.
    const p2tr = request('10000', P2TR);
    expect(() => checkPaymentFee(payment([20000], 765, 10000, P2TR), p2tr, fees)).not.toThrow();
    expect(() => checkPaymentFee(payment([20000], 766, 10000, P2TR), p2tr, fees)).toThrow(FEE_RATE_TOO_HIGH);
  });

  it('refuses without a usable fast rate', () => {
    const noFast = { rates: { ...fees.rates, fast: Number.NaN } };
    expect(() => checkPaymentFee(payment([20000], 141, 10000), input, noFast)).toThrow(FEE_RATE_TOO_HIGH);
  });

  it('refuses a fee above the share of the amount even inside the fast rate', () => {
    // 141 sats is inside 705, but above 10 % of 1000 sats.
    expect(() => checkPaymentFee(payment([20000], 141, 1000), request('1000'), fees)).toThrow(FEE_TOO_HIGH);
  });

  it('refuses a PSBT that does not pay the request before it looks at the fee', () => {
    const foreign = prepared([20000], 141, [
      { address: OTHER, amount: 10000 },
      { address: CHANGE, amount: 9859 },
    ]);
    expect(() => checkPaymentFee(foreign, input, fees)).toThrow(PAYMENT_MISMATCH);
  });
});

// SEC-276: the device's own limit of the fee of a cancellation's replacement.
describe('checkCancelFee', () => {
  // A replacement as BitcoinSend decodes it: `inputs` own P2WPKH inputs, one output back to the wallet.
  const cancel = (inputs: number, fee: number | bigint, refund: string | undefined = P2WPKH) => ({
    summary: { inputs: Array.from({ length: inputs }, () => ({})), outputs: [{ address: refund }], fee },
  });
  const rates = (fast: number) => ({ rates: { fast } });

  it('allows a replacement of a payment sent at the fast rate, and refuses one sat more', () => {
    // 1 input, 1 P2WPKH output: 110 vB. The payment it replaces had at most 43 bytes more: 153 vB at 3 sat/vB is
    // 459 sats, and the replacement pays 1 sat/vB of its 110 vB more: 569 sats.
    expect(transactionVsize(1, [22])).toBe(110);
    expect(LARGEST_OUTPUT_BYTES).toBe(43);
    expect(() => checkCancelFee(cancel(1, 392), rates(3))).not.toThrow();
    expect(() => checkCancelFee(cancel(1, 569), rates(3))).not.toThrow();
    expect(() => checkCancelFee(cancel(1, BigInt(570)), rates(3))).toThrow(FEE_RATE_TOO_HIGH);
  });

  it('counts every input of the replacement and rounds a fractional rate up', () => {
    // 3 inputs: 246 vB. 0.5 × (246 + 43) = 144.5, paid as 145, + 246 = 391.
    expect(transactionVsize(3, [22])).toBe(246);
    expect(() => checkCancelFee(cancel(3, 391), rates(0.5))).not.toThrow();
    expect(() => checkCancelFee(cancel(3, 392), rates(0.5))).toThrow(FEE_RATE_TOO_HIGH);
    // 0.3 × 153 = 45.9, paid as 46, + 110 = 156.
    expect(() => checkCancelFee(cancel(1, 156), rates(0.3))).not.toThrow();
    expect(() => checkCancelFee(cancel(1, 157), rates(0.3))).toThrow(FEE_RATE_TOO_HIGH);
  });

  it('counts the fast rate at most at the highest rate the wallet signs', () => {
    expect(HIGHEST_FEE_RATE).toBe(1000);
    // 1000 × 153 + 110 = 153110, whatever higher rate wallet-api reports.
    expect(() => checkCancelFee(cancel(1, 153_110), rates(5000))).not.toThrow();
    expect(() => checkCancelFee(cancel(1, 153_111), rates(5000))).toThrow(FEE_RATE_TOO_HIGH);
  });

  it.each([Number.NaN, 0, -1, undefined as unknown as number])('refuses without a usable fast rate (%p)', (fast) => {
    expect(() => checkCancelFee(cancel(1, 1), rates(fast))).toThrow(FEE_RATE_TOO_HIGH);
  });

  it('refuses a refund to an address it cannot size', () => {
    expect(() => checkCancelFee(cancel(1, 392, 'not-an-address'), rates(3))).toThrow(OUTPUT_TYPE_UNKNOWN);
  });
});
