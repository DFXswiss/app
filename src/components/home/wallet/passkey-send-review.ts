import BigNumber from 'bignumber.js';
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

// A sell signs without the desk's review screen, so the PSBT must stay inside what wallet-api
// itself quotes. Both limits are taken from the PSBT, not from the prepare response: its fee may not
// exceed `fast` × transactionVsize() with 72-byte signatures, and it may not exceed MAX_FEE_SHARE of
// the amount. The 72-byte vsize is the one wallet-api prices on (a sell prepares at `normal`,
// often equal to `fast` on mainnet), so a fee wallet-api quotes at a rate up to `fast` passes. The cap
// is on that upper bound, so the rate the signed transaction really pays can be above `fast`: every
// byte a signature comes out shorter than 72 makes the transaction 0.25 vB smaller, per input. A
// typical 71-byte signature saves 0.25 vB per input, more is rare; at `fast` that is a fraction of a
// sat/vB above it. Fails closed when the fast rate is not a usable number or an output address has no
// known script type, and (through sendReview) when the outputs do not pay exactly the request. Returns
// the review it checked (its fee rate uses the same 72-byte vsize, as on the confirm screen).
export function checkPaymentFee(prepared: PreparedBitcoinSend, request: SendRequest, fees: SendFees): SendReview {
  const review = sendReview(prepared, request);
  const fast = new BigNumber(fees.rates.fast);
  // fee > fast × vsize is fee ÷ vsize > fast without the rounding of a division. wallet-api charges whole sats,
  // ceil(rate × vsize), so with a fractional rate (0.2 sat/vB for 141 vB is 28.2 sat, paid as 29) the bound is that
  // product rounded up.
  if (
    !fast.isFinite() ||
    new BigNumber(review.fee).gt(fast.times(psbtVsize(prepared)).integerValue(BigNumber.ROUND_CEIL))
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

// The parts of a cancellation BitcoinSend verified (PreparedBitcoinCancel) that the fee check reads: its PSBT summary.
export interface CancelFeeSummary {
  summary: { inputs: unknown[]; outputs: { address?: string }[]; fee: bigint | number };
}

// Cancel payment (SEC-276): the highest fee this device signs for the replacement wallet-api prepared, from the PSBT
// summary BitcoinSend decoded and the current `fast` rate of `fees()`, the rate the send flow bounds its fee by. The
// replacement spends the inputs of the payment and pays one output back to the wallet; the payment it replaces paid
// at most one more output (its destination next to the change), so it was at most LARGEST_OUTPUT_BYTES larger. A
// payment sent at a rate up to `fast` therefore paid at most `fast` × (vsize + LARGEST_OUTPUT_BYTES), and the
// replacement rules ask the replacement to pay that plus 1 sat/vB of its own vsize. Above that the fee is refused
// with the send flow's text, and fails closed when the fast rate is not a usable number. The rate counts at most
// HIGHEST_FEE_RATE, the highest rate this wallet signs a payment at, whatever `fees()` reports.
export function checkCancelFee(prepared: CancelFeeSummary, fees: { rates: { fast: number } }): void {
  const fast = BigNumber.min(fees.rates.fast, HIGHEST_FEE_RATE);
  const { inputs, outputs, fee } = prepared.summary;
  const vsize = transactionVsize(
    inputs.length,
    outputs.map((output) => outputScriptLength(output.address)),
  );
  const limit = fast
    .times(vsize + LARGEST_OUTPUT_BYTES)
    .integerValue(BigNumber.ROUND_CEIL)
    .plus(vsize);
  if (!fast.isFinite() || fast.lte(0) || new BigNumber(sats(fee)).gt(limit)) throw new Error(FEE_RATE_TOO_HIGH);
}
