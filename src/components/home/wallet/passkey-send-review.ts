import BigNumber from 'bignumber.js';
import type { SendFees, SendInput, SendReview } from './passkey-transfer';
import type { PreparedBitcoinSend } from './wallet-client';

// Highest share of the paid amount a payment without a review screen (sell, swap) may spend as fee.
export const MAX_FEE_SHARE = 0.1;
export const FEE_RATE_TOO_HIGH = 'The network fee rate of this payment is above the current fast rate.';
export const FEE_TOO_HIGH = 'The network fee of this payment is too high for its amount.';
export const OUTPUT_TYPE_UNKNOWN = 'The prepared payment pays to an address type this wallet cannot size.';

// Bytes a Bitcoin compact-size integer takes for the given value (input and output counts).
export function compactSizeLength(value: number): number {
  if (value < 0xfd) return 1;
  if (value <= 0xffff) return 3;
  return 5;
}

const BECH32_PREFIXES = ['bc', 'tb', 'bcrt'];

// Length in bytes of the output script an address pays to. Segwit addresses (bech32/bech32m) are told
// apart by witness version and data length: v0 with a 20-byte program is P2WPKH (22 bytes), v0 with a
// 32-byte program P2WSH (34 bytes), v1 with a 32-byte program P2TR (34 bytes). A 20-byte program
// takes 32 data characters, a 32-byte program 52; one version character and six checksum characters
// come on top. Base58 addresses are told apart by their leading character: P2PKH (1, m, n) is 25
// bytes, P2SH (3, 2) 23. The SDK has already checked the destination against the request and the
// change against the own change address, so this only reads the type; any other address fails closed.
export function outputScriptLength(address: string | undefined): number {
  const text = (address ?? '').toLowerCase();
  const separator = text.lastIndexOf('1');
  if (separator > 0 && BECH32_PREFIXES.includes(text.slice(0, separator))) {
    const data = text.slice(separator + 1);
    if (data[0] === 'q' && data.length === 39) return 22;
    if ((data[0] === 'q' || data[0] === 'p') && data.length === 59) return 34;
    throw new Error(OUTPUT_TYPE_UNKNOWN);
  }
  const base58 = address ?? '';
  if (/^[1mn][1-9A-HJ-NP-Za-km-z]{25,34}$/.test(base58)) return 25;
  if (/^[23][1-9A-HJ-NP-Za-km-z]{25,34}$/.test(base58)) return 23;
  throw new Error(OUTPUT_TYPE_UNKNOWN);
}

// Length in bytes of a P2WPKH signature: a DER-encoded secp256k1 ECDSA signature plus the sighash
// byte. DER is 0x30, total length, then 0x02, length and value for r and again for s; r and s are
// positive integers below the curve order, minimally encoded, with a leading zero byte when the top
// bit is set. The longest is 33-byte r and s: 6 + 33 + 33 + 1 = 73 bytes, but the low-S rule
// (BIP 146) keeps s at 32 bytes, so 6 + 33 + 32 + 1 = 72 at most. The shortest valid encoding is
// one-byte r and s: 6 + 1 + 1 + 1 = 9 bytes. The signer does not grind for a low R and r and s are
// not otherwise bounded below, so 9 is the only length no valid signature can undercut; with
// RFC 6979 nonces a signature that short is astronomically unlikely, but not excluded.
export const MAX_SIGNATURE_LENGTH = 72;
export const MIN_SIGNATURE_LENGTH = 9;
// Non-witness bytes of one input: previous txid (32), vout (4), empty scriptSig length (1), sequence (4).
const INPUT_BASE = 32 + 4 + 1 + 4;

// vsize in vB of the signed transaction, from the inputs it spends, the scripts it pays to and the
// length of each signature. The ring spends P2WPKH inputs only; each output is sized by the script its
// address pays to. weight = 4 × non-witness bytes (version, counts, inputs, outputs, locktime) +
// witness bytes (segwit marker and flag, one P2WPKH witness per input: item count, signature length,
// signature, public key length and the 33-byte compressed public key); vsize = ⌈weight ÷ 4⌉, as the
// network counts it. The only part not known before signing is the signature length. By default it
// is counted at its 72-byte maximum, so the result is an upper bound: exact for such signatures and
// 0.25 vB per byte each shorter signature saves above the real vsize.
export function transactionVsize(
  inputs: number,
  outputScripts: number[],
  signatureLength: number = MAX_SIGNATURE_LENGTH,
): number {
  const outputs = outputScripts.reduce((total, script) => total + 8 + compactSizeLength(script) + script, 0);
  const counts = compactSizeLength(inputs) + compactSizeLength(outputScripts.length);
  // version (4) + counts + inputs + outputs + locktime (4)
  const base = 4 + counts + INPUT_BASE * inputs + outputs + 4;
  const witness = 2 + (1 + 1 + signatureLength + 1 + 33) * inputs;
  return Math.ceil((4 * base + witness) / 4);
}

// Lower bound of the vsize: every signature counted at MIN_SIGNATURE_LENGTH. The weight grows with
// every signature byte and ⌈weight ÷ 4⌉ never falls when the weight grows, so no signed transaction
// with these inputs and outputs is smaller. A fee within rate × this vsize therefore pays at most that
// rate, whatever signatures the signer produces.
export function minTransactionVsize(inputs: number, outputScripts: number[]): number {
  return transactionVsize(inputs, outputScripts, MIN_SIGNATURE_LENGTH);
}

const sats = (value: number | string | bigint): string => value.toString();

// Same rule as sendAmount() in passkey-payment: 'max' or plain digits of sats, nothing else.
function requestedSats(amount: string): bigint | 'max' {
  if (amount === 'max') return 'max';
  if (!/^\d+$/.test(amount)) throw new Error(`Invalid amount in sats: ${amount}`);
  return BigInt(amount);
}

function psbtOutputScripts({ summary }: PreparedBitcoinSend): number[] {
  return summary.outputs.map((output) => outputScriptLength(output.address));
}

function psbtVsize(prepared: PreparedBitcoinSend): number {
  return transactionVsize(prepared.summary.inputs.length, psbtOutputScripts(prepared));
}

function psbtMinVsize(prepared: PreparedBitcoinSend): number {
  return minTransactionVsize(prepared.summary.inputs.length, psbtOutputScripts(prepared));
}

// Fee rate in sat/vB the PSBT pays: its fee over the vsize of the signed transaction.
function psbtFeeRate(prepared: PreparedBitcoinSend): BigNumber {
  return new BigNumber(sats(prepared.summary.fee)).div(psbtVsize(prepared));
}

// The confirm screen shows what the SDK verified. BitcoinSend checks the PSBT against the request
// before confirm() runs: it pays exactly the requested amount (or, for `max`, everything without
// change) to the requested destination and the rest back to the own change address. So destination
// and amount are the request's, the fee is the PSBT's (inputs minus outputs), and the change is what
// is left of the PSBT inputs. The fee rate (sat/vB) is the PSBT's too: its fee divided by
// transactionVsize() with 72-byte signatures, rounded to one decimal; shorter signatures make the
// rate actually paid slightly higher. The rate in wallet-api's prepare response is not used, because
// nothing ties it to the PSBT.
export function sendReview(prepared: PreparedBitcoinSend, input: Pick<SendInput, 'destination' | 'amount'>): SendReview {
  const { summary } = prepared;
  const spent = summary.inputs.reduce((total, row) => total + row.amount, BigInt(0)) - summary.fee;
  const requested = requestedSats(input.amount);
  const amount = requested === 'max' ? spent : requested;
  const change = spent - amount;
  if (amount < BigInt(0) || change < BigInt(0)) throw new Error('The prepared payment does not match the request.');
  return {
    destination: input.destination,
    amount: sats(amount),
    fee: sats(summary.fee),
    feeRate: psbtFeeRate(prepared).decimalPlaces(1, BigNumber.ROUND_HALF_UP).toString(),
    change: sats(change),
  };
}

// Sell and swap sign without the desk's review screen, so the PSBT must stay inside what wallet-api
// itself quotes. Both limits are taken from the PSBT, not from the prepare response: its fee may not
// exceed `fast` × minTransactionVsize(), and it may not exceed MAX_FEE_SHARE of the amount. Measured
// against the lower bound of the vsize, the rate the signed transaction really pays is not above
// `fast` for any signature length; a fee at the fast rate over the 72-byte vsize is refused. Fails
// closed when the fast rate is not a usable number or an output address has no known script type.
// Returns the review it checked (its fee rate uses the 72-byte vsize, as on the confirm screen).
export function checkPaymentFee(
  prepared: PreparedBitcoinSend,
  input: Pick<SendInput, 'destination' | 'amount'>,
  fees: SendFees,
): SendReview {
  const review = sendReview(prepared, input);
  const fast = new BigNumber(fees.rates.fast);
  // fee > fast × minVsize is fee ÷ minVsize > fast without the rounding of a division.
  if (!fast.isFinite() || new BigNumber(review.fee).gt(fast.times(psbtMinVsize(prepared)))) {
    throw new Error(FEE_RATE_TOO_HIGH);
  }
  if (new BigNumber(review.fee).gt(new BigNumber(review.amount).times(MAX_FEE_SHARE))) throw new Error(FEE_TOO_HIGH);
  return review;
}
