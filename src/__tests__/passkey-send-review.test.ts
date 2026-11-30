import {
  FEE_RATE_TOO_HIGH,
  FEE_TOO_HIGH,
  MAX_FEE_SHARE,
  MAX_SIGNATURE_LENGTH,
  MIN_SIGNATURE_LENGTH,
  OUTPUT_TYPE_UNKNOWN,
  checkPaymentFee,
  compactSizeLength,
  minTransactionVsize,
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

// A verified PSBT summary with the given input amounts, output addresses and fee. `feeRate` is what
// wallet-api reports in its prepare response; the device must not rely on it.
function prepared(inputs: number[], fee: number, outputs = [P2WPKH, P2WPKH], feeRate = 3): PreparedBitcoinSend {
  return {
    prepare: { feeRate },
    summary: {
      network: 'regtest',
      inputs: inputs.map((amount, vout) => ({ txid: 'tx', vout, amount: BigInt(amount), path: `m/84'/1'/0'/0/${vout}` })),
      outputs: outputs.map((address) => ({ address, amount: BigInt(1) })),
      fee: BigInt(fee),
    },
  } as unknown as PreparedBitcoinSend;
}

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

describe('minTransactionVsize', () => {
  it('counts every signature at the shortest valid DER length with sighash byte', () => {
    // 0x30 len 0x02 1 r 0x02 1 s + sighash: 9 bytes.
    expect(MIN_SIGNATURE_LENGTH).toBe(9);
    // 63 witness bytes less per input than at 72 bytes: 15.75 vB.
    // One input, two P2WPKH outputs: weight 4 · 113 + 47 = 499, ⌈124.75⌉ = 125.
    expect(minTransactionVsize(1, [22, 22])).toBe(125);
    expect(minTransactionVsize(1, [22])).toBe(94);
    // Two inputs, two P2WPKH outputs: weight 4 · 154 + 92 = 708, exactly 177.
    expect(minTransactionVsize(2, [22, 22])).toBe(177);
    expect(minTransactionVsize(2, [22])).toBe(146);
    expect(minTransactionVsize(1, [34, 22])).toBe(137);
    expect(minTransactionVsize(253, [22])).toBe(13263);
  });

  it('is never above the vsize of any signature length a signer can produce', () => {
    for (const [inputs, outputs] of [
      [1, [22, 22]],
      [2, [22]],
      [3, [34, 25, 23]],
      [253, [22]],
    ] as [number, number[]][]) {
      const lower = minTransactionVsize(inputs, outputs);
      for (let length = MIN_SIGNATURE_LENGTH; length <= MAX_SIGNATURE_LENGTH; length++) {
        expect(lower).toBeLessThanOrEqual(transactionVsize(inputs, outputs, length));
      }
      expect(lower).toBe(transactionVsize(inputs, outputs, MIN_SIGNATURE_LENGTH));
      expect(transactionVsize(inputs, outputs)).toBe(transactionVsize(inputs, outputs, MAX_SIGNATURE_LENGTH));
    }
  });
});

describe('sendReview', () => {
  it('shows the requested amount, the rest of the PSBT inputs as change and the PSBT fee rate', () => {
    // 141 sats over 209 vB (2 inputs, 2 P2WPKH outputs).
    expect(sendReview(prepared([10000, 5000], 141), { destination: 'bcrt1qdest', amount: '12000' })).toEqual({
      destination: 'bcrt1qdest',
      amount: '12000',
      fee: '141',
      feeRate: '0.7',
      change: '2859',
    });
  });

  it('shows everything spendable and no change for max', () => {
    // 141 sats over 178 vB (2 inputs, 1 P2WPKH output).
    expect(sendReview(prepared([10000, 5000], 141, [P2WPKH]), { destination: 'bcrt1qdest', amount: 'max' })).toEqual({
      destination: 'bcrt1qdest',
      amount: '14859',
      fee: '141',
      feeRate: '0.8',
      change: '0',
    });
  });

  it('shows the rate the transaction pays, whatever wallet-api reports in its prepare response', () => {
    // 1410 sats over 141 vB is 10 sat/vB.
    expect(sendReview(prepared([20000], 1410, [P2WPKH, P2WPKH], 1), { destination: 'd', amount: '10000' }).feeRate).toBe(
      '10',
    );
    // A P2TR destination is 12 vB larger than a P2WPKH one: 1530 sats over 153 vB is 10 sat/vB.
    expect(sendReview(prepared([20000], 1530, [P2TR, P2WPKH]), { destination: 'd', amount: '10000' }).feeRate).toBe(
      '10',
    );
  });

  it('refuses a PSBT that cannot pay the requested amount, an invalid amount and an unknown output', () => {
    expect(() => sendReview(prepared([1000], 141), { destination: 'd', amount: '900' })).toThrow(
      'The prepared payment does not match the request.',
    );
    expect(() => sendReview(prepared([100], 141), { destination: 'd', amount: 'max' })).toThrow(
      'The prepared payment does not match the request.',
    );
    expect(() => sendReview(prepared([1000], 141), { destination: 'd', amount: '1.5' })).toThrow(
      'Invalid amount in sats',
    );
    expect(() => sendReview(prepared([1000], 141, ['d', P2WPKH]), { destination: 'd', amount: '500' })).toThrow(
      OUTPUT_TYPE_UNKNOWN,
    );
  });
});

describe('checkPaymentFee', () => {
  const fees = { rates: { fast: 5, normal: 3, slow: 1 } };
  const input = { destination: 'd', amount: '10000' };
  // One P2WPKH input, destination and change: 125 vB at the shortest signature (141 vB at the longest),
  // so `fast` allows 5 × 125 = 625 sats.
  const fastFee = 5 * 125;

  it('accepts a PSBT at a normal rate and up to the fast rate, and returns its review', () => {
    expect(checkPaymentFee(prepared([20000], 141), input, fees)).toEqual({
      destination: 'd',
      amount: '10000',
      fee: '141',
      feeRate: '1',
      change: '9859',
    });
    // The review keeps the 72-byte vsize: 625 sats over 141 vB is shown as 4.4 sat/vB.
    expect(checkPaymentFee(prepared([20000], fastFee), input, fees).feeRate).toBe('4.4');
    expect(fastFee).toBeLessThanOrEqual(10000 * MAX_FEE_SHARE);
  });

  it('accepts a fee exactly at fast × the smallest vsize and refuses one sat more', () => {
    expect(() => checkPaymentFee(prepared([20000], fastFee), input, fees)).not.toThrow();
    expect(() => checkPaymentFee(prepared([20000], fastFee + 1), input, fees)).toThrow(FEE_RATE_TOO_HIGH);
    // A fractional fast rate: 1.5 × 125 = 187.5 sats, so 187 passes and 188 does not.
    const fractional = { rates: { fast: 1.5, normal: 1, slow: 1 } };
    expect(() => checkPaymentFee(prepared([20000], 187), input, fractional)).not.toThrow();
    expect(() => checkPaymentFee(prepared([20000], 188), input, fractional)).toThrow(FEE_RATE_TOO_HIGH);
  });

  it('never lets the signed transaction pay above the fast rate, whatever its signature length', () => {
    // The largest fee the check accepts, over the vsize at every length from 9 to 72 bytes.
    expect(() => checkPaymentFee(prepared([20000], fastFee), input, fees)).not.toThrow();
    for (let length = MIN_SIGNATURE_LENGTH; length <= MAX_SIGNATURE_LENGTH; length++) {
      expect(fastFee / transactionVsize(1, [22, 22], length)).toBeLessThanOrEqual(fees.rates.fast);
    }
    // The fast rate over the 72-byte vsize (705 sats) pays above it with shorter signatures: with a
    // 70-byte signature the transaction is 140 vB, 705 ÷ 140 ≈ 5.04 sat/vB. It is refused.
    expect(transactionVsize(1, [22, 22], 70)).toBe(140);
    expect(705 / transactionVsize(1, [22, 22], 70)).toBeGreaterThan(fees.rates.fast);
    expect(() => checkPaymentFee(prepared([20000], 5 * 141), input, fees)).toThrow(FEE_RATE_TOO_HIGH);
  });

  it('refuses a PSBT whose own fee rate is above the fast rate while wallet-api reports a low rate', () => {
    expect(() => checkPaymentFee(prepared([20000], fastFee + 1, [P2WPKH, P2WPKH], 3), input, fees)).toThrow(
      FEE_RATE_TOO_HIGH,
    );
    // 1 BTC sell with a 0.01 BTC fee: inside MAX_FEE_SHARE, but far above the fast rate.
    expect(() =>
      checkPaymentFee(prepared([110000000], 1000000), { destination: 'd', amount: '100000000' }, fees),
    ).toThrow(FEE_RATE_TOO_HIGH);
  });

  it('allows the larger fee a P2TR destination needs at the same rate', () => {
    // 137 vB at the shortest signature, at 5 sat/vB 685 sats: above 5 × 125, but exactly the cap here.
    expect(() => checkPaymentFee(prepared([20000], 685, [P2TR, P2WPKH]), input, fees)).not.toThrow();
    expect(() => checkPaymentFee(prepared([20000], 686, [P2TR, P2WPKH]), input, fees)).toThrow(FEE_RATE_TOO_HIGH);
  });

  it('refuses without a usable fast rate', () => {
    expect(() => checkPaymentFee(prepared([20000], 141), input, { rates: { ...fees.rates, fast: Number.NaN } })).toThrow(
      FEE_RATE_TOO_HIGH,
    );
  });

  it('refuses a fee above the share of the amount even inside the fast rate', () => {
    // 141 sats is inside 625, but above 10 % of 1000 sats.
    expect(() => checkPaymentFee(prepared([20000], 141), { destination: 'd', amount: '1000' }, fees)).toThrow(
      FEE_TOO_HIGH,
    );
  });
});
