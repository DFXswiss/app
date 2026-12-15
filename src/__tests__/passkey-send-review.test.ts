import { RawTx } from '@scure/btc-signer';
import { sha256x2 } from '@scure/btc-signer/utils';
import {
  CANCEL_PAYMENT_UNPROVEN,
  FEE_RATE_TOO_HIGH,
  FEE_TOO_HIGH,
  HIGHEST_FEE_RATE,
  LARGEST_OUTPUT_BYTES,
  MAX_FEE_SHARE,
  MAX_SIGNATURE_LENGTH,
  MIN_SIGNATURE_LENGTH,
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
  // A replacement as BitcoinSend decodes it: `inputs` own P2WPKH inputs, one output back to the wallet. wallet-api
  // reports a fee of 0 for the payment it replaces and sends no signed payment, so only the fast limit counts here.
  const cancel = (inputs: number, fee: number | bigint, refund: string | undefined = P2WPKH) => ({
    prepare: { replacesTxid: 'f'.repeat(64), originalFee: 0 },
    summary: {
      inputs: Array.from({ length: inputs }, (_, vout) => ({ txid: 'e'.repeat(64), vout, amount: BigInt(100_000) })),
      outputs: [{ address: refund }],
      fee,
    },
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

// A signed P2WPKH payment as RawTx (@scure/btc-signer) encodes it: each input spends `outpoints[i]` with a witness of a
// `signatureLength`-byte signature and a 33-byte public key; each output pays `values[i]` to a P2WPKH script.
type SignedPayment = ReturnType<typeof RawTx.decode>;
const hexOf = (bytes: Uint8Array) => Buffer.from(bytes).toString('hex');
const strippedOf = (tx: SignedPayment) => RawTx.encode({ ...tx, segwitFlag: false, witnesses: undefined });
const txidOf = (tx: SignedPayment) => hexOf(sha256x2(strippedOf(tx)).reverse());
function signedPayment(outpoints: { txid: string; vout: number }[], values: number[], signatureLength = 72) {
  return {
    version: 2,
    segwitFlag: true,
    inputs: outpoints.map(({ txid, vout }) => ({
      txid: Uint8Array.from(Buffer.from(txid, 'hex')),
      index: vout,
      finalScriptSig: new Uint8Array(),
      sequence: 0xfffffffd,
    })),
    outputs: values.map((value, i) => ({
      amount: BigInt(value),
      script: Uint8Array.from([0x00, 0x14, ...Array<number>(20).fill(i + 1)]),
    })),
    witnesses: outpoints.map(() => [new Uint8Array(signatureLength).fill(0x30), new Uint8Array(33).fill(0x02)]),
    lockTime: 0,
  } as SignedPayment;
}

// SEC-276: the replacement limit starts from the payment it replaces, proven from its signed transaction.
describe('checkCancelFee from the payment it replaces', () => {
  const rates = (fast: number) => ({ rates: { fast } });
  const INPUT_AMOUNT = 10_000_000;
  const outpoint = (i: number) => ({ txid: `${i.toString(16).padStart(4, '0')}${'a'.repeat(60)}`, vout: i % 3 });

  // wallet-api's price of a cancelling replacement (src/bitcoin/bitcoin-cancel.ts, replacementFee, with feeForVsize of
  // fee-estimates.ts): the highest of the market rate for its size, the payment's fee plus 0.1 sat/vB of its size, and
  // one sat above the payment's own fee rate. Its vsize is estimateVsize of one P2WPKH output, transactionVsize here.
  const feeForVsize = (vsize: number, rate: number) => Math.ceil((vsize * Math.ceil(rate * 10 - 1e-6)) / 10);
  // wallet-api's vsizeOf of the signed payment: its serialization without and with witnesses.
  const vsizeOf = (tx: SignedPayment) => Math.ceil((strippedOf(tx).length * 3 + RawTx.encode(tx).length) / 4);
  function walletApiFee(inputs: number, originalFee: number, originalVsize: number, marketRate: number): number {
    const vsize = transactionVsize(inputs, [22]);
    return Math.max(
      feeForVsize(vsize, marketRate),
      originalFee + feeForVsize(vsize, 0.1),
      Math.floor((originalFee * vsize) / originalVsize) + 1,
    );
  }

  // A payment of this wallet as wallet-api stores it after the device signed it: `inputs` own P2WPKH inputs of
  // INPUT_AMOUNT each, a destination output and the change (or one output for a send of everything), at `rate` sat/vB
  // over the 72-byte vsize, with signatures of `signatureLength` bytes. Returns the prepared cancellation wallet-api
  // makes of it, with its signed transaction or (`withTransaction` false) without it, as before DFXswiss/wallet-api#173.
  // `packageFee` adds what a payment pays for unconfirmed parents (CPFP, sent with includeUnconfirmed) to its own fee.
  function payment(
    inputs: number,
    rate: number,
    options: { outputs?: 1 | 2; signatureLength?: number; packageFee?: number } = {},
  ) {
    const outputs = options.outputs ?? 2;
    const fee =
      feeForVsize(transactionVsize(inputs, outputs === 2 ? [22, 22] : [22]), rate) + (options.packageFee ?? 0);
    const total = inputs * INPUT_AMOUNT;
    const values = outputs === 2 ? [15_000, total - 15_000 - fee] : [total - fee];
    const tx = signedPayment(
      Array.from({ length: inputs }, (_, i) => outpoint(i)),
      values,
      options.signatureLength,
    );
    const prepared = (
      replacementFee: number | bigint,
      withTransaction = true,
      change: Record<string, unknown> = {},
    ) => ({
      prepare: {
        replacesTxid: txidOf(tx),
        originalFee: fee,
        ...(withTransaction ? { originalTransaction: hexOf(RawTx.encode(tx)) } : {}),
        ...change,
      },
      summary: {
        inputs: Array.from({ length: inputs }, (_, i) => ({ ...outpoint(i), amount: BigInt(INPUT_AMOUNT) })),
        outputs: [{ address: P2WPKH }],
        fee: replacementFee,
      },
    });
    return {
      tx,
      fee,
      prepared,
      walletApiFee: (marketRate: number) => walletApiFee(inputs, fee, vsizeOf(tx), marketRate),
    };
  }

  it('cancels a payment sent at a custom rate far above Fast and proves the fee it paid', () => {
    // 1 input, destination and change: 141 vB at 50 sat/vB is 7050 sats, while Fast is 3 sat/vB.
    const sent = payment(1, 50);
    expect(sent.fee).toBe(7050);
    // wallet-api asks 7050 + ⌈0.1 × 110⌉ = 7061 sats for the replacement of 110 vB.
    expect(sent.walletApiFee(3)).toBe(7061);
    expect(checkCancelFee(sent.prepared(7061), rates(3))).toEqual({ fee: BigInt(7050), vsize: 140 });
    // The payment's vsize counted with 68-byte signatures: 113 bytes without witness, ⌈(4 × 113 + 2 + 104) ÷ 4⌉ = 140.
    // The limit: max(7050 + 11, ⌊7050 × 110 ÷ 140⌋ + 1 = 5540) + 110 = 7171; the fast limit is 569.
    expect(checkCancelFee(sent.prepared(7171), rates(3))).toEqual({ fee: BigInt(7050), vsize: 140 });
    expect(() => checkCancelFee(sent.prepared(7172), rates(3))).toThrow(FEE_RATE_TOO_HIGH);
  });

  it('bounds a payment that paid less than Fast by the fast limit, and the replacement limit by its own rate', () => {
    // One output (a send of everything) at 1 sat/vB: 110 vB, as large as its replacement.
    const sent = payment(1, 1, { outputs: 1 });
    expect(sent.fee).toBe(110);
    // Fast of 3: the fast limit 569 is the higher one.
    expect(() => checkCancelFee(sent.prepared(569), rates(3))).not.toThrow();
    expect(() => checkCancelFee(sent.prepared(570), rates(3))).toThrow(FEE_RATE_TOO_HIGH);
    // At the highest rate, the payment's own rate counts: 110 000 sats over 109 vB (68-byte signatures) is above the
    // incremental relay fee: max(110 011, ⌊110 000 × 110 ÷ 109⌋ + 1 = 111 010) + 110 = 111 120.
    const highest = payment(1, 1000, { outputs: 1 });
    expect(highest.fee).toBe(110_000);
    expect(() => checkCancelFee(highest.prepared(111_120), rates(3))).not.toThrow();
    expect(() => checkCancelFee(highest.prepared(111_121), rates(3))).toThrow(FEE_RATE_TOO_HIGH);
  });

  it('lets every replacement wallet-api prices pass, with many inputs, rising fees and a payment above Fast', () => {
    let cases = 0;
    for (const inputs of [1, 2, 5, 30, 300]) {
      for (const outputs of [1, 2] as const) {
        for (const signatureLength of [71, 72]) {
          // The rates of the payment: the lowest relay rate, Normal and Fast of a quiet network, a custom rate far
          // above Fast (as when the mempool minimum is above the Fast estimate), and the highest rate.
          for (const rate of [0.1, 1, 3, 15, 50, 1000]) {
            const sent = payment(inputs, rate, { outputs, signatureLength });
            for (const fast of [0.1, 1, 3, 20]) {
              const fee = sent.walletApiFee(fast);
              // The device reads Fast after wallet-api priced the replacement: the same or, as fees rose, higher.
              for (const deviceFast of [fast, fast * 2]) {
                expect(checkCancelFee(sent.prepared(fee), rates(deviceFast))).toEqual({
                  fee: BigInt(sent.fee),
                  vsize: expect.any(Number),
                });
                // Before wallet-api sends the signed payment, its reported fee gives the same room.
                expect(checkCancelFee(sent.prepared(fee, false), rates(deviceFast))).toBeUndefined();
                cases += 2;
              }
            }
          }
        }
      }
    }
    expect(cases).toBe(5 * 2 * 2 * 6 * 4 * 2 * 2);
  });

  it('refuses a replacement that pays more than the replacement rules ask of the proven payment', () => {
    // wallet-api reports a far higher fee for the payment than it paid: the proof refuses it.
    const sent = payment(3, 50);
    expect(() => checkCancelFee(sent.prepared(sent.walletApiFee(3), true, { originalFee: 50_000 }), rates(3))).toThrow(
      CANCEL_PAYMENT_UNPROVEN,
    );
    // A replacement fee 10 000 sats above what the rules ask is refused.
    expect(() => checkCancelFee(sent.prepared(sent.walletApiFee(3) + 10_000), rates(3))).toThrow(FEE_RATE_TOO_HIGH);
  });

  it('fails closed when the signed payment does not prove the payment', () => {
    const sent = payment(2, 5);
    const fee = sent.walletApiFee(3);
    const refused = (prepared: ReturnType<typeof sent.prepared>) =>
      expect(() => checkCancelFee(prepared, rates(3))).toThrow(CANCEL_PAYMENT_UNPROVEN);
    // Another payment than the one the customer chose (its txid is another).
    refused(sent.prepared(fee, true, { replacesTxid: 'b'.repeat(64) }));
    const other = payment(2, 6);
    refused(sent.prepared(fee, true, { originalTransaction: hexOf(RawTx.encode(other.tx)) }));
    // No transaction at all.
    for (const garbage of ['', 'zz', '0200', 42, {}])
      refused(sent.prepared(fee, true, { originalTransaction: garbage }));
    // The replacement does not spend every input of the payment, or spends one more: an amount is not proven.
    const prepared = sent.prepared(fee);
    refused({ ...prepared, summary: { ...prepared.summary, inputs: prepared.summary.inputs.slice(1) } });
    refused({
      ...prepared,
      summary: { ...prepared.summary, inputs: [...prepared.summary.inputs, { ...outpoint(7), amount: BigInt(1) }] },
    });
    refused({
      ...prepared,
      summary: { ...prepared.summary, inputs: [prepared.summary.inputs[0], prepared.summary.inputs[0]] },
    });
    // A signed payment with as many inputs as the replacement, with its own txid, that spends another outpoint than the
    // replacement does, or one outpoint twice: an amount of it is not proven.
    const spending = (outpoints: { txid: string; vout: number }[]) => {
      const tx = { ...sent.tx, inputs: signedPayment(outpoints, [1]).inputs };
      return sent.prepared(fee, true, { replacesTxid: txidOf(tx), originalTransaction: hexOf(RawTx.encode(tx)) });
    };
    refused(spending([outpoint(7), outpoint(1)]));
    refused(spending([outpoint(0), outpoint(0)]));
    // The payment pays out more than the proven amounts of its inputs, and wallet-api reports exactly that negative fee:
    // only the refusal of a negative fee stops it, not the comparison with the reported fee.
    const paidOut = sent.tx.outputs.reduce((total, output) => total + output.amount, BigInt(0));
    const negativeFee = Number(BigInt(2) - paidOut);
    expect(negativeFee).toBeLessThan(0);
    refused({
      ...prepared,
      prepare: { ...prepared.prepare, originalFee: negativeFee },
      summary: {
        ...prepared.summary,
        inputs: prepared.summary.inputs.map((input) => ({ ...input, amount: BigInt(1) })),
      },
    });
  });

  it('counts the payment’s size without its witnesses, so a transaction without them proves the same', () => {
    const sent = payment(4, 50);
    const fee = sent.walletApiFee(3);
    const proven = checkCancelFee(sent.prepared(fee), rates(3));
    const withoutWitnesses = hexOf(strippedOf(sent.tx));
    expect(checkCancelFee(sent.prepared(fee, true, { originalTransaction: withoutWitnesses }), rates(3))).toEqual(
      proven,
    );
    // Witnesses shorter than any signature change nothing either.
    const short = { ...sent.tx, witnesses: sent.tx.witnesses?.map(() => [new Uint8Array(9), new Uint8Array(33)]) };
    expect(
      checkCancelFee(sent.prepared(fee, true, { originalTransaction: hexOf(RawTx.encode(short)) }), rates(3)),
    ).toEqual(proven);
    expect(proven?.vsize).toBe(transactionVsize(4, [22, 22], MIN_SIGNATURE_LENGTH));
  });

  it('until wallet-api sends the signed payment, trusts its reported fee up to the highest rate', () => {
    const sent = payment(1, 50);
    // Without the signed payment nothing is proven: the review gets no paid fee.
    expect(checkCancelFee(sent.prepared(7061, false), rates(3))).toBeUndefined();
    // A reported fee is counted at most at 1000 sat/vB over 153 vB: 153 000; its own size at least 109 vB.
    // max(153 000 + 11, ⌊153 000 × 110 ÷ 109⌋ + 1 = 154 404) + 110 = 154 514.
    const inflated = { originalFee: 1_000_000_000 };
    expect(() => checkCancelFee(sent.prepared(154_514, false, inflated), rates(3))).not.toThrow();
    expect(() => checkCancelFee(sent.prepared(154_515, false, inflated), rates(3))).toThrow(FEE_RATE_TOO_HIGH);
    for (const originalFee of [-1, 1.5, Number.NaN, '7050']) {
      expect(() => checkCancelFee(sent.prepared(7061, false, { originalFee }), rates(3))).toThrow(
        CANCEL_PAYMENT_UNPROVEN,
      );
    }
  });

  // A deviation until DFXswiss/wallet-api#173: a payment whose own fee includes a CPFP package fee can be above the cap
  // of the reported fee; without the signed payment its honest cancellation is refused, with it the proof allows it.
  it('refuses an honest cancellation above the cap of the reported fee until the signed payment proves it', () => {
    // 1 input at 60 sat/vB over 141 vB (8460 sats) plus 165 000 sats for unconfirmed parents.
    const sent = payment(1, 60, { packageFee: 165_000 });
    expect(sent.fee).toBe(173_460);
    // wallet-api asks 173 460 + ⌈0.1 × 110⌉ = 173 471 sats.
    const fee = sent.walletApiFee(3);
    expect(fee).toBe(173_471);
    expect(checkCancelFee(sent.prepared(fee), rates(3))).toEqual({ fee: BigInt(173_460), vsize: 140 });
    // Without it the reported fee counts at most 153 000 sats: the limit is 154 514 (see above).
    expect(() => checkCancelFee(sent.prepared(fee, false), rates(3))).toThrow(FEE_RATE_TOO_HIGH);
  });
});
