import BigNumber from 'bignumber.js';
import { RawTx } from '@scure/btc-signer';
import { sha256x2 } from '@scure/btc-signer/utils';
import type { SendFees, SendInput, SendReview } from './passkey-transfer';
import type { PreparedBitcoinSend } from './wallet-client';

// Highest share of the paid amount a payment without a review screen (a DFX sell) may spend as fee.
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
// (BIP 146) keeps s at 32 bytes, so 6 + 33 + 32 + 1 = 72 at most. The signer does not grind for a
// low R: r needs the leading zero byte about half the time, so a signature is 72 or 71 bytes in about
// equal measure. Every further byte less needs r or s to start with eight zero bits, about 1 in 256,
// so 70 bytes or fewer is rare.
export const MAX_SIGNATURE_LENGTH = 72;
// Non-witness bytes of one input: previous txid (32), vout (4), empty scriptSig length (1), sequence (4).
const INPUT_BASE = 32 + 4 + 1 + 4;

// vsize in vB of the signed transaction, from the inputs it spends, the scripts it pays to and the
// length of each signature. The ring spends P2WPKH inputs only; each output is sized by the script its
// address pays to. weight = 4 × non-witness bytes (version, counts, inputs, outputs, locktime) +
// witness bytes (segwit marker and flag, one P2WPKH witness per input: item count, signature length,
// signature, public key length and the 33-byte compressed public key); vsize = ⌈weight ÷ 4⌉, as the
// network counts it. The only part not known before signing is the signature length. By default it
// is counted at its 72-byte maximum, so the result is an upper bound: exact for such signatures, and
// above the real vsize by 0.25 vB for every byte a shorter signature saves, per input. A typical
// 71-byte signature saves 0.25 vB per input (which the rounding up can absorb); more is rare. This is
// the vsize wallet-api prices its fee on, so a fee at a rate over it pays slightly above that rate.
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

// Fee rate in sat/vB the PSBT pays: its fee over the vsize of the signed transaction.
function psbtFeeRate(prepared: PreparedBitcoinSend): BigNumber {
  return new BigNumber(sats(prepared.summary.fee)).div(psbtVsize(prepared));
}

// Shown instead of the confirm screen when the PSBT does not pay what the customer asked for.
export const PAYMENT_MISMATCH = 'The prepared payment does not match your request. Nothing was signed.';

// What the device asked BitcoinSend for: the destination and amount the customer entered and the own
// change address passkeySend() put into the request (sendAddresses() in passkey-bitcoin).
export type SendRequest = Pick<SendInput, 'destination' | 'amount'> & { changeAddress: string };

type PsbtOutput = PreparedBitcoinSend['summary']['outputs'][number];

function isBech32(address: string): boolean {
  const text = address.toLowerCase();
  const separator = text.lastIndexOf('1');
  return separator > 0 && BECH32_PREFIXES.includes(text.slice(0, separator));
}

// Bech32 addresses are case-insensitive (a QR code often carries them in capitals), base58 is not.
function sameAddress(a: string | undefined, b: string): boolean {
  if (a === undefined) return false;
  return a === b || (isBech32(b) && a.toLowerCase() === b.toLowerCase());
}

const total = (rows: { amount: bigint }[]): bigint => rows.reduce((sum, row) => sum + row.amount, BigInt(0));

// Splits the PSBT outputs into the payment and the change back to the own change address, and checks
// them against the request. Every output pays either the requested destination or the own change
// address; any other output is foreign. The payment is exactly one output to the destination with the
// requested amount; for `max` it is the only output. When the customer pays to the own change address
// (a send to the current receive address), the payment is the first output with the requested amount
// and the rest is change. Inputs minus fee must equal the outputs, so the fee shown is the one paid.
function paymentOutputs(prepared: PreparedBitcoinSend, request: SendRequest): { payment: PsbtOutput; change: bigint } {
  const { inputs, outputs, fee } = prepared.summary;
  const requested = requestedSats(request.amount);
  const mismatch = () => new Error(PAYMENT_MISMATCH);
  if (total(inputs) - fee !== total(outputs)) throw mismatch();
  const expected = (row: PsbtOutput) =>
    sameAddress(row.address, request.destination) || sameAddress(row.address, request.changeAddress);
  if (!outputs.every(expected)) throw mismatch();
  let payment: PsbtOutput | undefined;
  if (requested === 'max') {
    payment = outputs.length === 1 ? outputs[0] : undefined;
  } else if (sameAddress(request.changeAddress, request.destination)) {
    payment = outputs.find((row) => row.amount === requested);
  } else {
    const toDestination = outputs.filter((row) => sameAddress(row.address, request.destination));
    payment = toDestination.length === 1 && toDestination[0].amount === requested ? toDestination[0] : undefined;
  }
  if (!payment || !sameAddress(payment.address, request.destination)) throw mismatch();
  return { payment, change: total(outputs) - payment.amount };
}

// The confirm screen shows what the device signs, read from the PSBT summary BitcoinSend hands to
// confirm(): destination and amount are the payment output's, the change is the sum of the outputs to
// the own change address, and the fee is the PSBT's (inputs minus outputs). The SDK checks the PSBT
// against the request before confirm() runs; this repeats that check on the outputs themselves and
// refuses, before anything is shown or signed, a PSBT that pays another destination, another amount
// or an extra output (paymentOutputs). The fee rate (sat/vB) is the PSBT's too: its fee divided by
// transactionVsize() with 72-byte signatures, rounded to one decimal; shorter signatures make the
// rate actually paid slightly higher. The rate in wallet-api's prepare response is not used, because
// nothing ties it to the PSBT.
export function sendReview(prepared: PreparedBitcoinSend, request: SendRequest): SendReview {
  const { payment, change } = paymentOutputs(prepared, request);
  return {
    destination: payment.address as string,
    amount: sats(payment.amount),
    fee: sats(prepared.summary.fee),
    feeRate: psbtFeeRate(prepared).decimalPlaces(1, BigNumber.ROUND_HALF_UP).toString(),
    change: sats(change),
  };
}

// The part of a prepared payment's fee that pays for unconfirmed parents (wallet-api's `packageFee`, child pays for
// parent), with the vsize of those parents; 0 when the payment spends no unconfirmed output. @dfx.swiss/wallet has
// already checked it against the PSBT, the requested rate and the mempool limits (verifyBitcoinPrepare); the values
// are checked again here because they come from the network.
export function packageFeeOf(prepared: PreparedBitcoinSend): { fee: BigNumber; ancestorVsize: BigNumber } {
  const reported = prepared.prepare.packageFee;
  const fee = new BigNumber(String(reported?.fee ?? 0));
  const ancestorVsize = new BigNumber(String(reported?.ancestorVsize ?? 0));
  if (!fee.isInteger() || fee.isNegative() || !ancestorVsize.isInteger() || ancestorVsize.isNegative()) {
    throw new Error(PAYMENT_MISMATCH);
  }
  return { fee, ancestorVsize };
}

// A sell signs without the desk's review screen, so the PSBT must stay inside what wallet-api
// itself quotes. Every limit is taken from the PSBT, not from the prepare response, except the part
// for unconfirmed parents (packageFeeOf), which @dfx.swiss/wallet has bounded already: the fee minus
// packageFee.fee may not exceed `fast` × transactionVsize() with 72-byte signatures, packageFee.fee
// may not exceed `fast` × packageFee.ancestorVsize, and the whole fee (packageFee.fee included) may
// not exceed MAX_FEE_SHARE of the amount. The 72-byte vsize is the one wallet-api prices on (a sell
// prepares at `normal`, often equal to `fast` on mainnet), so a fee wallet-api quotes at a rate up to
// `fast` passes. The cap is on that upper bound, so the rate the signed transaction really pays can be
// above `fast`: every byte a signature comes out shorter than 72 makes the transaction 0.25 vB smaller,
// per input. A typical 71-byte signature saves 0.25 vB per input, more is rare; at `fast` that is a
// fraction of a sat/vB above it. Fails closed when the fast rate is not a usable number or an output
// address has no known script type, and (through sendReview) when the outputs do not pay exactly the
// request. Returns the review it checked (its fee rate uses the same 72-byte vsize, as on the confirm
// screen).
export function checkPaymentFee(prepared: PreparedBitcoinSend, request: SendRequest, fees: SendFees): SendReview {
  const review = sendReview(prepared, request);
  const fast = new BigNumber(fees.rates.fast);
  // A payment that spends unconfirmed outputs pays for its unconfirmed parents too: that part is bounded by `fast` over
  // the parents' vsize, the rest by `fast` over the payment's own vsize. The share cap below covers the whole fee.
  const parents = packageFeeOf(prepared);
  // fee > fast × vsize is fee ÷ vsize > fast without the rounding of a division. wallet-api charges whole sats,
  // ceil(rate × vsize), so with a fractional rate (0.2 sat/vB for 141 vB is 28.2 sat, paid as 29) each bound is that
  // product rounded up.
  if (
    !fast.isFinite() ||
    parents.fee.gt(fast.times(parents.ancestorVsize).integerValue(BigNumber.ROUND_CEIL)) ||
    new BigNumber(review.fee).minus(parents.fee).gt(fast.times(psbtVsize(prepared)).integerValue(BigNumber.ROUND_CEIL))
  ) {
    throw new Error(FEE_RATE_TOO_HIGH);
  }
  if (new BigNumber(review.fee).gt(new BigNumber(review.amount).times(MAX_FEE_SHARE))) throw new Error(FEE_TOO_HIGH);
  return review;
}

// The most bytes one more output adds: value (8), script length (1) and the longest script outputScriptLength
// accepts (34, P2WSH or P2TR).
export const LARGEST_OUTPUT_BYTES = 8 + 1 + 34;
// The highest fee rate in sat/vB this wallet signs a payment at: CUSTOM_FEE_RATE_MAX of the send page and
// MAX_PREPARE_FEE_RATE of @dfx.swiss/wallet.
export const HIGHEST_FEE_RATE = 1000;

// The shortest P2WPKH signature counted for the payment a cancellation replaces: 68 bytes (a 67-byte DER signature and
// the sighash byte). Its signatures are 72 or 71 bytes (MAX_SIGNATURE_LENGTH); one of 68 bytes or fewer needs r and s
// together to start with 24 zero bits, about 1 in 16 million per input. Counting it shorter makes the payment's vsize a
// lower bound, so the fee rate it paid an upper bound, whatever witness the transaction wallet-api sent carries.
export const MIN_SIGNATURE_LENGTH = 68;
// The incremental relay fee of Bitcoin Core since 29.1 in sat/vB: what a replacement pays for its own size on top of
// the fee of the payment it replaces (wallet-api's INCREMENTAL_RELAY_SAT_PER_VB).
export const INCREMENTAL_RELAY_FEE_RATE = 0.1;
// Refused when the signed payment that wallet-api sends with a prepared cancellation is not the payment the customer
// chose, does not spend exactly the inputs of the replacement, or pays another fee than wallet-api reports for it.
export const CANCEL_PAYMENT_UNPROVEN =
  'The payment to cancel could not be verified on this device. Nothing was signed.';

// The parts of a cancellation BitcoinSend verified (PreparedBitcoinCancel) that the fee check reads: its PSBT summary,
// with the inputs whose amounts BitcoinSend proved by their previous transactions, and of wallet-api's answer the
// payment it replaces, the fee wallet-api reports for it and, once wallet-api sends it, its signed transaction (hex).
export interface CancelFeeSummary {
  prepare: { replacesTxid: string; originalFee: number; originalTransaction?: unknown };
  summary: {
    inputs: { txid: string; vout: number; amount: bigint | number }[];
    outputs: { address?: string }[];
    fee: bigint | number;
  };
}

// The payment a cancellation replaces, as this device proved it from its signed transaction: its fee, and the lower
// bound of its vsize with signatures of MIN_SIGNATURE_LENGTH.
export interface ProvenCancelledPayment {
  fee: bigint;
  vsize: number;
}

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

// Proves the payment a cancellation replaces from `originalTransaction`, the signed transaction wallet-api sends with
// the prepared cancellation; undefined while wallet-api sends none. Refused with CANCEL_PAYMENT_UNPROVEN unless:
// - it decodes and its txid, the double SHA-256 of its serialization without witnesses, is `replacesTxid`, the payment
//   the customer chose: so it is that payment, byte for byte, whoever sent it;
// - it spends exactly the inputs of the replacement, each once: their amounts are the ones BitcoinSend proved by the
//   previous transaction of each input (`nonWitnessUtxo`), so its fee, those amounts minus its outputs, is proven;
// - that fee is not negative and is the `originalFee` wallet-api reports.
// Its vsize is counted from its serialization without witnesses, which the txid commits to, and one P2WPKH witness per
// input with a signature of MIN_SIGNATURE_LENGTH: a lower bound, whatever witnesses it carries.
export function proveCancelledPayment(prepared: CancelFeeSummary): ProvenCancelledPayment | undefined {
  const raw = prepared.prepare.originalTransaction;
  if (raw === undefined || raw === null) return undefined;
  const unproven = () => new Error(CANCEL_PAYMENT_UNPROVEN);
  if (typeof raw !== 'string' || !/^(?:[0-9a-fA-F]{2})+$/.test(raw)) throw unproven();
  let payment: ReturnType<typeof RawTx.decode>;
  let stripped: Uint8Array;
  try {
    payment = RawTx.decode(Uint8Array.from(raw.match(/../g) as string[], (byte) => parseInt(byte, 16)));
    // The serialization without witnesses: what the txid commits to, and the non-witness part of the vsize.
    stripped = RawTx.encode({ ...payment, segwitFlag: false, witnesses: undefined });
  } catch {
    throw unproven();
  }
  // The txid is the double SHA-256 of that serialization, shown in reverse byte order.
  if (hex(sha256x2(stripped).reverse()) !== String(prepared.prepare.replacesTxid).toLowerCase()) throw unproven();
  const { inputs } = prepared.summary;
  const amounts = new Map(inputs.map((input) => [`${input.txid.toLowerCase()}:${input.vout}`, BigInt(input.amount)]));
  if (amounts.size !== inputs.length || payment.inputs.length !== inputs.length) throw unproven();
  let spent = BigInt(0);
  for (const input of payment.inputs) {
    // RawTx decodes the previous txid in display order, as the PSBT summary has it.
    const key = `${hex(input.txid)}:${input.index}`;
    const amount = amounts.get(key);
    if (amount === undefined) throw unproven();
    amounts.delete(key);
    spent += amount;
  }
  const paid = payment.outputs.reduce((total, output) => total + output.amount, BigInt(0));
  if (paid > spent) throw unproven();
  const fee = spent - paid;
  if (!Number.isSafeInteger(prepared.prepare.originalFee) || fee !== BigInt(prepared.prepare.originalFee)) {
    throw unproven();
  }
  const witness = 2 + (1 + 1 + MIN_SIGNATURE_LENGTH + 1 + 33) * payment.inputs.length;
  return { fee, vsize: Math.ceil((4 * stripped.length + witness) / 4) };
}

// Cancel payment (SEC-276): the highest fee this device signs for the replacement wallet-api prepared. The replacement
// spends every input of the payment and pays one output back to the wallet; `vsize` is its size from the PSBT summary
// with 72-byte signatures. The limit is the higher of two:
// (a) the fast limit: a payment sent at a rate up to the current `fast` of `fees()` (counted at most at
//     HIGHEST_FEE_RATE) paid at most `fast` × (vsize + LARGEST_OUTPUT_BYTES), as it had at most one more output; its
//     replacement pays that plus 1 sat/vB of its own vsize;
// (b) the replacement limit: what the replacement rules ask of a replacement of THIS payment, from its fee F and the
//     lower bound of its vsize V: F + ⌈INCREMENTAL_RELAY_FEE_RATE × vsize⌉ (its fee plus the incremental relay fee for
//     the replacement's size) or ⌊F × vsize ÷ V⌋ + 1 (above the payment's own fee rate), whichever is higher, plus a
//     margin of 1 sat/vB of the replacement's vsize.
// (b) is what wallet-api charges at most besides the market rate (its replacementFee), so a payment sent at a custom
// rate above `fast` can always be cancelled. F and V are proven (proveCancelledPayment) when wallet-api sends the
// signed payment. Until it does, F is wallet-api's `originalFee`, counted at most at HIGHEST_FEE_RATE over the largest
// size the payment can have (vsize + LARGEST_OUTPUT_BYTES), and V is the smallest size it can have (its inputs and one
// P2WPKH output with signatures of MIN_SIGNATURE_LENGTH): that bound trusts wallet-api's figure. Refused with the send
// flow's text above the limit, and when the fast rate is not a usable number. Returns the proven payment, or undefined
// when nothing about it is proven.
// The proof narrows only (b). `fast` of (a) comes from the same wallet-api (fees()), so in either mode a forged `fast`
// lets (a) reach HIGHEST_FEE_RATE × (vsize + LARGEST_OUTPUT_BYTES) + vsize (153 110 sats for one input).
// Deviation until DFXswiss/wallet-api#173 (the signed payment with every cancellation): without the proof, an honest
// payment whose own fee is above HIGHEST_FEE_RATE × (vsize + LARGEST_OUTPUT_BYTES), as when it paid a CPFP package
// fee for unconfirmed parents (sent with includeUnconfirmed), is refused, though the proof would allow it. The cap
// stays: raising it would let a forged `originalFee` raise the limit with it.
export function checkCancelFee(
  prepared: CancelFeeSummary,
  fees: { rates: { fast: number } },
): ProvenCancelledPayment | undefined {
  const fast = BigNumber.min(fees.rates.fast, HIGHEST_FEE_RATE);
  const { inputs, outputs, fee } = prepared.summary;
  const vsize = transactionVsize(
    inputs.length,
    outputs.map((output) => outputScriptLength(output.address)),
  );
  if (!fast.isFinite() || fast.lte(0)) throw new Error(FEE_RATE_TOO_HIGH);
  const fastLimit = fast
    .times(vsize + LARGEST_OUTPUT_BYTES)
    .integerValue(BigNumber.ROUND_CEIL)
    .plus(vsize);

  const proven = proveCancelledPayment(prepared);
  let paymentFee: BigNumber;
  let paymentVsize: number;
  if (proven) {
    paymentFee = new BigNumber(proven.fee.toString());
    paymentVsize = proven.vsize;
  } else {
    const reported = prepared.prepare.originalFee;
    if (!Number.isSafeInteger(reported) || reported < 0) throw new Error(CANCEL_PAYMENT_UNPROVEN);
    paymentFee = BigNumber.min(reported, new BigNumber(HIGHEST_FEE_RATE).times(vsize + LARGEST_OUTPUT_BYTES));
    paymentVsize = transactionVsize(inputs.length, [22], MIN_SIGNATURE_LENGTH);
  }
  const replacementLimit = BigNumber.max(
    paymentFee.plus(new BigNumber(INCREMENTAL_RELAY_FEE_RATE).times(vsize).integerValue(BigNumber.ROUND_CEIL)),
    paymentFee.times(vsize).idiv(paymentVsize).plus(1),
  ).plus(vsize);

  if (new BigNumber(sats(fee)).gt(BigNumber.max(fastLimit, replacementLimit))) throw new Error(FEE_RATE_TOO_HIGH);
  return proven;
}
