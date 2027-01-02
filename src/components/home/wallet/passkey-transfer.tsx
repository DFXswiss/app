import type { WalletBitcoinOutgoing, WalletDestination } from '@dfx.swiss/core';
import type { KeyRing } from '@dfx.swiss/wallet';
import BigNumber from 'bignumber.js';
import {
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
  type JSX,
} from 'react';
import { useSettingsContext } from '../../../contexts/settings.context';
import {
  ADDRESS_COPIED,
  COPY_REFUSED_TILE,
  PAYMENT_REQUEST_COPIED,
  TXID_COPIED,
  useCopyFeedback,
  type CopyFeedback,
} from './passkey-copy';
import { QrBasic } from '../../payment/qr-code';
import { FeatureFlags } from '../../../config/feature-flags';
import { Lnurl } from '../../../util/lnurl';
import {
  addressGroups,
  amountSats,
  amountText,
  bitcoinAddressHint,
  browserLanguages,
  btcText,
  decimalSeparator,
  RECEIVE_PENDING,
  receiveAddress as bitcoinReceiveAddress,
  shortMiddle,
  switchAmountUnit,
  typedSeparator,
  type AmountUnit,
  type PasskeyBitcoinNetwork,
} from './passkey-bitcoin';
import {
  isFeeRateRefusal,
  PASSKEY_ERROR_FALLBACK,
  PASSKEY_ERROR_FEE_RATE,
  passkeyAlreadySent,
  passkeyErrorCode,
  passkeyRefusedAfterSent,
} from './passkey-error-text';
import {
  AMOUNT_BELOW_DUST,
  belowDust,
  parseRecipient,
  recipientDustLimit,
  recipientOf,
} from './passkey-send-recipient';
import { GlassDesignContext } from './passkey-glass/context';
import { passkeyMessage } from './passkey-host';
import type { QrSign } from './passkey-qr-mark';
import PasskeyReceiveCode from './passkey-receive-code';
import type { ReceiveRequest } from './passkey-receive-request';
import { bindScannedDestination, DESTINATION_NOT_SCANNED, scannedReceiver } from './passkey-scanned-destination';
import {
  LightningAddressNote,
  LightningAddressSwitch,
  useLightningAddress,
  type LightningAddressState,
} from './passkey-lightning-address';
import { outgoingTitle } from './passkey-outgoing';
import { useSubmittedPayment } from './passkey-payment-status';
import { qrDecoder, type BarcodeDetectorCtor, type QrDecoder } from './passkey-qr-decoder';
import {
  AMOUNT_CHANGED_NOTE,
  endedNote,
  FEE_CHANGED_NOTE,
  PAYMENT_NOT_FINAL,
  PAYMENT_NOT_FINAL_HINT,
  PAYMENT_NOT_FINAL_STATUS,
  PAYMENT_OPEN_HINT,
  PAYMENT_REFUSED,
  PAYMENT_RESUBMIT_HINT,
  keptPaymentTxid,
  paymentFailure,
  paymentRefusal,
  PREPARED_AGAIN,
  prepareEnded,
  refusalDetail,
  sendFailureText,
  sentNotFinal,
  submitFailureCode,
} from './passkey-submit';
import PasskeySheet from './passkey-sheet';
import { LightningBackContext } from './passkey-send-back';
import {
  OVER_BALANCE,
  PasskeySendForm,
  SendDoneScreen,
  SendFacts,
  SendReviewCards,
  SendReviewScreen,
} from './passkey-send-views';
import { useSendPageStep } from './passkey-wallet-page';
import {
  formatFiatValue,
  PRICES_NOT_CURRENT,
  reviewFiat,
  useFiatValue,
  type PrepareFiat,
  type SendFiat,
} from './passkey-fiat-value';
import { TEST_VALUE_HINT } from './passkey-wallet-card';
import {
  entrySats,
  entryUnits,
  exceedsBalance,
  isFiatUnit,
  nextEntryUnit,
  satsToFiat,
  switchEntryUnit,
  useBtcPrices,
  type EntryUnit,
} from './passkey-fiat-amount';
import { PASSKEY_ERROR_FUNDS } from './passkey-error-text';
import { liveVersionPolled, noteNews } from './passkey-live';
import type { WalletCurrency } from './passkey-price';

export type ReceiveFamily = 'evm' | 'bitcoin' | 'spark';
export const RECEIVE_FAMILIES: ReceiveFamily[] = ['evm', 'bitcoin', 'spark'];

// The families whose receive address this device derives. Spark is not one of them: its address and its Lightning
// invoices come from wallet-api's receive answer (passkey-spark-receive.tsx), on the network wallet-api runs on.
export type DerivedReceiveFamily = Exclude<ReceiveFamily, 'spark'>;

// Bitcoin uses the receive index wallet-api answered (checked on this device, see answeredReceiveIndex); before it
// named one, no address is guessed. EVM has one address.
export function receiveAddress(keys: KeyRing, family: DerivedReceiveFamily, bitcoinIndex?: number): string {
  if (family === 'evm') return keys.evm(0).address;
  if (bitcoinIndex === undefined) throw new Error(RECEIVE_PENDING);
  return bitcoinReceiveAddress(keys, bitcoinIndex);
}

export type FeeChoice = 'fast' | 'normal' | 'slow';
export const FEE_CHOICES: FeeChoice[] = ['fast', 'normal', 'slow'];
// Switch walletUltraFee: wallet-api's rates without Slow; Ultra comes before them and Fast is preselected.
export const ULTRA_FEE_CHOICES: FeeChoice[] = ['fast', 'normal'];
const FEE_LABELS: Record<FeeChoice, string> = { fast: 'Fast', normal: 'Normal', slow: 'Slow' };

// The fee choice preselected on "Check the payment": Fast with the switch walletUltraFee, Normal without it.
export function defaultFeeChoice(ultraFee: boolean): FeeChoice {
  return ultraFee ? 'fast' : 'normal';
}

// Refusals of a prepare that another fee or another amount can resolve: the review then keeps a way to change the
// amount, and for those that depend on the fee also the fee choice, never only Back (DFXswiss/app#2110).
// FeeExceedsAmount and InsufficientFunds depend on the fee as much as on the amount, a refused rate on the rate only;
// dust and too many coins on the amount only.
const FEE_REFUSALS: readonly string[] = ['FeeExceedsAmount', 'InsufficientFunds', 'insufficient-funds'];
const RATE_REFUSALS: readonly string[] = ['FeeRateOutOfRange', 'invalid-fee-rate'];
const AMOUNT_REFUSALS: readonly string[] = ['AmountBelowDust', 'amount-below-dust', 'TooManyInputs', 'PsbtTooLarge'];

// The refusals a lower fee can resolve: the preselected fee falls back from them (lowerFeeChoice).
const LOWER_FEE_REFUSALS = FEE_REFUSALS;

export type RefusalRemedy = 'fee' | 'rate' | 'sent' | 'amount';

// What can resolve a refused prepare: another fee or the amount ('fee'), another fee only ('rate'), the amount only
// ('amount'), or neither (undefined). 'sent': exactly this payment was sent already, or the network had taken it and may
// still confirm it, so nothing is left to resolve here; another fee or amount would be a second payment, and only a
// speed-up or a cancellation changes the one that is out.
export function refusalRemedy(error: unknown): RefusalRemedy | undefined {
  if (passkeyAlreadySent(error) || passkeyRefusedAfterSent(error)) return 'sent';
  const code = passkeyErrorCode(error);
  if (code === undefined) return undefined;
  if (FEE_REFUSALS.includes(code)) return 'fee';
  if (RATE_REFUSALS.includes(code)) return 'rate';
  return AMOUNT_REFUSALS.includes(code) ? 'amount' : undefined;
}

// `max` of wallet-api's refusal of an amount that needs more inputs than one payment takes (TooManyInputs): the highest
// amount one payment can send, in sats.
export function highestAmountOf(error: unknown): string | undefined {
  const max = (error as { max?: unknown } | null | undefined)?.max;
  return passkeyErrorCode(error) === 'TooManyInputs' && Number.isSafeInteger(max) && (max as number) > 0
    ? String(max)
    : undefined;
}

export function isLowerFeeRefusal(error: unknown): boolean {
  const code = passkeyErrorCode(error);
  return code !== undefined && LOWER_FEE_REFUSALS.includes(code);
}

// The next option below `choice` among the shown presets (`presets`, highest first) whose rate is lower than the rate of
// `choice`, or undefined when there is none. Without wallet-api's rates (fees not loaded) every lower option counts. The
// preselected fee falls back through it when wallet-api refuses it for the amount (FeeExceedsAmount, InsufficientFunds),
// so the payment is prepared at the highest option that can pay it; the review names the change (FEE_FALLBACK_NOTE).
export function lowerFeeChoice(
  choice: FeeChoice,
  presets: readonly FeeChoice[],
  rates?: Record<FeeChoice, number>,
): FeeChoice | undefined {
  const index = presets.indexOf(choice);
  if (index < 0) return undefined;
  return presets.slice(index + 1).find((lower) => rates === undefined || !(rates[lower] >= rates[choice]));
}

// A custom fee rate in sat/vB, a multiple of 0.1 such as 0.2 (switch walletCustomFee). The app only collects the
// number; wallet-api checks it against its bounds and refuses one outside them (FeeRateOutOfRange).
export interface CustomFeeRate {
  custom: number;
}

// Ultra (switch walletUltraFee): wallet-api's next-block rate (`nextBlock` of GET fees, its feature nextBlockFee),
// sent as that explicit rate (`feeRateSatPerVb`). The method is wallet-api's; the app adds no factor of its own.
export interface UltraFeeRate {
  ultra: number;
}

// The fee of a payment: one of wallet-api's rates, a custom rate, or the Ultra rate.
export type SendFeeRate = FeeChoice | CustomFeeRate | UltraFeeRate;

export function isCustomFeeRate(rate: SendFeeRate): rate is CustomFeeRate {
  return typeof rate === 'object' && 'custom' in rate;
}

export function isUltraFeeRate(rate: SendFeeRate): rate is UltraFeeRate {
  return typeof rate === 'object' && 'ultra' in rate;
}

// The Ultra rate wallet-api answered, or undefined when it sent none (its feature nextBlockFee off, an older
// wallet-api, no mempool histogram yet) or a value that is no rate @dfx.swiss/wallet takes (not a positive finite
// number up to CUSTOM_FEE_RATE_MAX). Without it Ultra is not offered and Fast stays preselected. The rate shown and
// prepared is sendableFeeRate of it.
export function ultraFeeRate(fees: SendFees | undefined): number | undefined {
  const rate = fees?.nextBlock;
  return typeof rate === 'number' && Number.isFinite(rate) && rate >= CUSTOM_FEE_RATE_MIN && rate <= CUSTOM_FEE_RATE_MAX
    ? sendableFeeRate(rate)
    : undefined;
}

// The explicit rate the fee path of this app takes for a target rate, never below it: the rate itself when
// isAllowedCustomFeeRate takes it (a multiple of 0.1 sat/vB, DFXswiss/app#2015 with DFXswiss/packages#345), else rounded
// UP to the next 0.1 sat/vB, at least CUSTOM_FEE_RATE_MIN. wallet-api's next-block rate is such a multiple, so it
// passes as it is (3.2 stays 3.2); a finer rate (3.25) becomes 3.3 instead of failing on the device.
export function sendableFeeRate(rate: number): number {
  if (isAllowedCustomFeeRate(rate)) return rate;
  return Math.max(CUSTOM_FEE_RATE_MIN, Math.ceil(rate * FEE_RATE_STEPS_PER_SAT - 1e-9) / FEE_RATE_STEPS_PER_SAT);
}

// The text of the Custom field: exactly as typed or pasted, only a number of digits (with a decimal separator) loses
// its leading zeros ("012" is the rate 12, "00,2" the rate 0.2; the zero before the separator stays). No character is
// dropped, so no text turns into another number: "1e2" never becomes 12, "1a2" never 12.
export function customFeeEntry(typed: string): string {
  return /^\d+(?:[.,]\d*)?$/.test(typed) ? typed.replace(/^0+(?=\d)/, '') : typed;
}

// The lowest custom rate: the minimum relay fee of Bitcoin Core since 29.1, 0.1 sat/vB. wallet-api's own bounds come
// with the fees (custom.min is this relay minimum).
export const CUSTOM_FEE_RATE_MIN = 0.1;

// The highest custom rate @dfx.swiss/wallet takes; wallet-api's own bounds are narrower and come with the fees.
export const CUSTOM_FEE_RATE_MAX = 1000;

// Fee rates are multiples of 0.1 sat/vB, the step of the relay fees of Bitcoin Core since 29.1.
const FEE_RATE_STEPS_PER_SAT = 10;

// The rate in steps of 0.1 sat/vB (0.2 is 2), or undefined for no finite number or a finer rate (0.15).
function feeRateSteps(rate: number): number | undefined {
  if (!Number.isFinite(rate)) return undefined;
  const steps = Math.round(rate * FEE_RATE_STEPS_PER_SAT);
  return Math.abs(rate * FEE_RATE_STEPS_PER_SAT - steps) < 1e-6 ? steps : undefined;
}

// The rate Apply sends for the text of the Custom field: ASCII digits with at most one decimal separator (spaces around
// it allowed) naming a multiple of 0.1 from CUSTOM_FEE_RATE_MIN to CUSTOM_FEE_RATE_MAX ("0.2", "1.5", "12"), or
// undefined for any other text (a finer fraction such as 0.15, an exponent, a sign, letters, other digits, 0, a number
// above the maximum). '.' is always a separator, ',' only where the language writes it so (`separator`, as for the
// amount). The conversion is on the digits, never a float of the text. Apply refuses undefined on the device and asks
// wallet-api nothing.
export function customFeeRate(entry: string, separator = '.'): number | undefined {
  const match = /^(\d+)(?:([.,])(\d+))?$/.exec(entry.trim());
  if (!match) return undefined;
  const [, whole, mark, fraction = ''] = match;
  if (mark === ',' && separator !== ',') return undefined;
  // A digit after the first decimal one other than 0 is finer than 0.1 sat/vB.
  if (/[1-9]/.test(fraction.slice(1))) return undefined;
  const rate = (Number(whole) * FEE_RATE_STEPS_PER_SAT + Number(fraction.charAt(0) || '0')) / FEE_RATE_STEPS_PER_SAT;
  return isAllowedCustomFeeRate(rate) ? rate : undefined;
}

// The rate Apply sends for the text of the Custom field: a valid rate (customFeeRate, which alone parses the text, with
// the same `separator`) that is also within wallet-api's bounds where the device knows them (SendFees.custom),
// compared as numbers, so fractional rates and bounds work too; undefined for a text Apply refuses at the field
// without asking wallet-api.
export function applicableCustomFeeRate(
  entry: string,
  bounds?: { min: number; max: number },
  separator = '.',
): number | undefined {
  const rate = customFeeRate(entry, separator);
  if (rate === undefined || (bounds !== undefined && (rate < bounds.min || rate > bounds.max))) return undefined;
  return rate;
}

export function isAllowedCustomFeeRate(rate: number): boolean {
  const steps = feeRateSteps(rate);
  return (
    steps !== undefined &&
    steps >= CUSTOM_FEE_RATE_MIN * FEE_RATE_STEPS_PER_SAT &&
    steps <= CUSTOM_FEE_RATE_MAX * FEE_RATE_STEPS_PER_SAT
  );
}

// A fee rate as the app language writes it, with its decimal separator and without grouping: 0.2 is "0,2" in German,
// 1000 is "1000". A rate in steps of 0.1 gets exactly one decimal when it has one; a finer rate (should wallet-api ever
// answer one) keeps its digits.
export function feeRateText(rate: number, separator = '.'): string {
  const steps = feeRateSteps(rate);
  const text =
    steps === undefined
      ? String(rate)
      : `${Math.floor(steps / FEE_RATE_STEPS_PER_SAT)}${
          steps % FEE_RATE_STEPS_PER_SAT === 0 ? '' : `.${steps % FEE_RATE_STEPS_PER_SAT}`
        }`;
  return text.replace('.', separator);
}

// Whether the Custom field holds anything to apply.
export function hasCustomFeeEntry(entry: string): boolean {
  return entry.trim() !== '';
}

export function sameFeeRate(a: SendFeeRate, b: SendFeeRate): boolean {
  if (isCustomFeeRate(a)) return isCustomFeeRate(b) && a.custom === b.custom;
  if (isUltraFeeRate(a)) return isUltraFeeRate(b) && a.ultra === b.ultra;
  return a === b;
}

// wallet-api's estimate of one of its options now, or undefined where it has none (no fees yet, no next-block rate, a
// custom rate).
function estimateOf(rate: SendFeeRate, fees: SendFees | undefined): number | undefined {
  if (typeof rate === 'string') return fees?.rates[rate];
  return isUltraFeeRate(rate) ? ultraFeeRate(fees) : undefined;
}

export interface SendFees {
  rates: Record<FeeChoice, number>;
  // wallet-api's bounds of a custom rate (its feature customFeeRate); absent while that feature is off.
  custom?: { min: number; max: number };
  // wallet-api's next-block rate in sat/vB (its feature nextBlockFee, DFXswiss/wallet-api#167); absent while that
  // feature is off, in an older wallet-api, or while it has no mempool histogram. Read through ultraFeeRate.
  nextBlock?: number;
}

// Protection against a typing error in the Custom field (switch walletUltraFee). wallet-api's bound of a custom rate is
// wide (up to 1000 sat/vB while its feature nextBlockFee is on) and no longer catches an extra digit, so the review
// warns and asks for an explicit confirmation instead of refusing:
// - HIGH_FEE_SHARE: the fee of the prepared payment is more than a tenth of the amount sent. The same share bounds the
//   fee of a sell, which has no review screen (MAX_FEE_SHARE of passkey-send-review.ts).
// - HIGH_FEE_RATE_MULTIPLE: the custom rate is more than twice the highest rate wallet-api offers (Ultra, else Fast).
//   Ultra already aims at the top of the next block, so more than twice it buys no earlier confirmation; an extra digit
//   makes a rate ten times as high and is always caught.
// - HIGH_FEE_RATE_FLOOR: a rate up to 10 sat/vB never warns by its rate, so a quiet network (Fast at 1 or 2 sat/vB) does
//   not warn for a few sats; 10 sat/vB was wallet-api's own lowest upper bound of a custom rate before the wide bound.
export const HIGH_FEE_SHARE = 0.1;
export const HIGH_FEE_RATE_MULTIPLE = 2;
export const HIGH_FEE_RATE_FLOOR = 10;
export const HIGH_FEE_TITLE = 'Please check the network fee';
export const HIGH_FEE_SHARE_TEXT = 'The network fee is more than a tenth of the amount.';
export const HIGH_FEE_RATE_TEXT = 'This fee rate is far above what the network asks for right now.';
export const HIGH_FEE_CONFIRM = 'I have checked the network fee and want to pay it.';

export type HighFeeReason = 'share' | 'rate';

// Why the fee of a payment prepared at a custom rate is so high that the review asks for a confirmation: none, or
// 'share' and/or 'rate' as described above. No integer is assumed for the rates, and an amount or fee that is no
// number never warns.
export function highFeeReasons(
  review: Pick<SendReview, 'amount' | 'fee'>,
  rate: number,
  fees: SendFees | undefined,
): HighFeeReason[] {
  const reasons: HighFeeReason[] = [];
  if (new BigNumber(review.fee).gt(new BigNumber(review.amount).times(HIGH_FEE_SHARE))) reasons.push('share');
  const offered = [ultraFeeRate(fees), fees?.rates.fast].filter(
    (value): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0,
  );
  if (offered.length > 0) {
    const limit = Math.max(HIGH_FEE_RATE_FLOOR, HIGH_FEE_RATE_MULTIPLE * Math.max(...offered));
    if (rate > limit) reasons.push('rate');
  }
  return reasons;
}

export interface SendInput {
  destination: string;
  // Whole sats as a decimal string, or 'max'. wallet-api receives only this amount, never the unit below.
  amount: string;
  feeRate: SendFeeRate;
  // The unit the user typed the amount in (switch walletBtcAmount), so review and result show it in that unit also
  // after the panel mounts again. Only the panel reads it; it is not part of the request to wallet-api.
  unit?: AmountUnit;
}

// The prepared payment as wallet-api returned it and the SDK verified it. Amounts are whole sats.
export interface SendReview {
  destination: string;
  amount: number | string;
  fee: number | string;
  feeRate: number | string;
  change: number | string;
  // wallet-api's values of the amount and the fee (`fiat` of the prepare answer, switch walletFiatValues); display only.
  fiat?: PrepareFiat;
}

export interface SendResult {
  txid: string;
  alreadySubmitted?: boolean;
  // wallet-api's state of the payment it took; `confirmed`: it is in a block.
  status?: 'queued' | 'broadcast' | 'confirmed';
}

export type SendPayment = (input: SendInput, confirm: (review: SendReview) => Promise<boolean>) => Promise<SendResult>;
// Submits the signed transaction of a payment that failed after signing again (passkeyResubmit).
export type ResubmitPayment = (failure: unknown, input: SendInput, review: SendReview) => Promise<SendResult>;

// The text of a payment error: wallet-api's sentence for the user where it sent one, else the text of the error's
// code (see paymentFailure); never a code or a raw message.
export function paymentErrorText(error: unknown): string {
  return paymentFailure(error).text;
}

export type SendProgress =
  | { status: 'submitting'; input: SendInput; review: SendReview }
  | { status: 'done'; input: SendInput; review: SendReview; result: SendResult }
  // `ended`: the prepared payment can no longer be sent (prepareEnded). The panel that confirmed it prepares it again and
  // shows the new review; a panel that mounted since shows the failure.
  // `failure`: the failure of a payment whose outcome is not known (`submit-unknown`), with its signed transaction
  // (keptFailure). It lives in this tab's memory for the open session only, like a kept sale (keepSellPayment).
  | { status: 'failed'; input: SendInput; review: SendReview; error: string; ended?: boolean; failure?: unknown };

// The failure a page keeps so that Try again submits the same signed payment: that of the last attempt, or the one
// before it when the last attempt failed on this device and says nothing of the payment.
export function lastSubmitFailure(caught: unknown, before?: unknown): unknown {
  return submitFailureCode(caught) ? caught : before;
}

// The part of it that outlives the page: a payment that may have been sent. A refused one is over, or its wallet-api
// answer says what to do.
export function keptFailure(caught: unknown, before?: unknown): { failure?: unknown } {
  const failure = lastSubmitFailure(caught, before);
  return submitFailureCode(failure) === 'submit-unknown' ? { failure } : {};
}

// Whether the outcome of the payment is kept as unknown: it is never replaced by a form for a new payment.
export function keepsPayment(progress: SendProgress | undefined): boolean {
  return progress?.status === 'failed' && progress.failure !== undefined;
}

const PASTE_UNAVAILABLE = 'Paste is not available in this browser.';
const SCAN_UNAVAILABLE = 'QR scanning is not available in this browser.';
const SCAN_INSECURE = 'QR scanning needs a secure connection (HTTPS). Paste or enter the address below.';
const SCAN_NO_CAMERA = 'No camera was found. Paste or enter the address below.';
const CAMERA_OFF = 'Camera access is off';
const CAMERA_OFF_HINT = 'Allow the camera to scan a QR code, or paste or enter the address below.';
const PASTE_INVALID = 'No Bitcoin address to paste';
const PASTE_INVALID_HINT = 'Copy a Bitcoin address first, or enter it by hand.';
const SEND_ALL_NOTE = 'The network fee is taken from the amount.';
const PREPARE_FAILED = 'The payment could not be prepared';
const PREPARE_FAILED_HINT = 'Nothing was sent. Try again.';
// Under the title of a refusal another fee or amount can resolve (refusalRemedy 'fee'): the fee choice and Change
// amount are on the same screen; for a refused rate (refusalRemedy 'rate') the fee choice only.
export const PREPARE_FAILED_CHOICE_HINT = 'Nothing was sent. Choose another network fee below or change the amount.';
export const PREPARE_FAILED_RATE_HINT = 'Nothing was sent. Choose another network fee below.';
// The preselected fee could not pay the amount and a lower option could (lowerFeeChoice): said on the review, so the
// fallback is never silent.
export const FEE_FALLBACK_NOTE = '{{from}} is not possible for this amount, so {{to}} is selected.';
// wallet-api's estimate of the chosen option moved after the payment was prepared at it: the option keeps the rate of the
// payment, and choosing it again prepares at the new estimate.
export const FEE_ESTIMATE_CHANGED_NOTE =
  'The estimate for {{option}} is now {{rate}} sat/vB. Choose {{option}} again to use it.';
export const CHANGE_AMOUNT = 'Change amount';
export const SEND_HIGHEST = 'Send the highest possible amount: {{amount}}';
// Under the Custom field while the payment on the review does not have the rate in the field yet (switch
// walletCustomFee); it describes the disabled Confirm and send.
export const CUSTOM_APPLY_HINT = 'Apply the fee rate to update the payment.';
// Under the Custom field for a text Apply refuses on the device (applicableCustomFeeRate), with the bounds it checked.
// It names no number format (customFeeRate decides what a rate is). One short line, so the review with its payment
// summary still fits a 1280×720 desktop.
export const CUSTOM_FEE_RANGE_ERROR = 'Enter a fee rate from {{min}} to {{max}} sat/vB.';
// The destination check of wallet-api (POST /v1/wallet/destination), where its config has it on: wallet-api says what
// a scanned, pasted or typed text is and which family pays it. The app reads no prefix and parses no invoice or URI.
export const DESTINATION_CHECKING = 'Checking the destination…';
export const DESTINATION_REFUSED = 'This destination cannot be used';
// wallet-api named a family this wallet cannot pay with (Lightning without its switch, its family or its session).
export const DESTINATION_UNSUPPORTED = 'This destination cannot be paid from this wallet.';
// A Bitcoin payment that may have been sent is kept: Lightning, which spends none of its coins, can still be paid from
// its page, a second Bitcoin payment cannot.
export const PAY_WITH_LIGHTNING = 'Pay with Lightning';
export const BITCOIN_PAYMENT_KEPT =
  'Your last Bitcoin payment may have been sent. Go back and submit it again before you make another Bitcoin payment.';
export const AMOUNT_FROM_CODE = 'The amount comes from the scanned or pasted code.';
// The one send field takes Lightning as well while the wallet has its view: a Bitcoin address then goes on-chain, and
// the amount step says so, so nobody mistakes it for a Lightning payment.
export const SEND_ON_CHAIN = 'Bitcoin (on-chain)';
export const SEND_ON_CHAIN_HINT = 'This payment goes to the Bitcoin network, not over Lightning.';

// A code with a Bitcoin address and a Lightning part (BIP-21 `lightning=`) whose Lightning part cannot be paid:
// wallet-api answers the address as the on-chain fallback with the reason (`fallback` of POST /v1/wallet/destination).
// The wallet never pays it silently: the amount step and "Check the payment" say that it goes on-chain, not over
// Lightning, and the review shows the on-chain fee the user confirms.
export type SendFallbackReason = 'expired' | 'otherNetwork' | 'hostNotAllowed' | 'unsupported' | 'unrecognized';
export const SEND_FALLBACK_TITLE = 'On-chain, not Lightning';
export const SEND_FALLBACK_HINT =
  'This payment goes to the Bitcoin address of the code, on-chain. Check the on-chain network fee before you confirm.';
export const SEND_FALLBACK_REASONS: Readonly<Record<SendFallbackReason, string>> = {
  expired: 'The Lightning invoice of this code has expired.',
  otherNetwork: 'The Lightning invoice of this code is for another network.',
  hostNotAllowed: 'The Lightning part of this code leads to a server the wallet does not pay.',
  unsupported: 'The wallet cannot pay the Lightning part of this code.',
  unrecognized: 'The Lightning part of this code cannot be read.',
};

// wallet-api's `fallback` of a destination answer, as far as it names the Lightning part; a reason this app does not
// know shows as `unsupported`. Undefined for an answer without a fallback.
export function sendFallbackOf(answer: WalletDestination): SendFallbackReason | undefined {
  const fallback = (answer as { fallback?: { from?: unknown; reason?: unknown } }).fallback;
  if (!fallback || fallback.from !== 'lightning') return undefined;
  const reason = fallback.reason;
  return typeof reason === 'string' && Object.prototype.hasOwnProperty.call(SEND_FALLBACK_REASONS, reason)
    ? (reason as SendFallbackReason)
    : 'unsupported';
}
// The stages of the send page: those of the Bitcoin send, and `lightning` while the page's own view pays a
// destination of another family that wallet-api named.
// `openCryptoPay` while its view pays an OpenCryptoPay link.
type PanelStage = SendStage | 'lightning' | 'openCryptoPay';

// An OpenCryptoPay link as the page hands it to its view: the text, the link this device read in it and wallet-api's
// answer.
export interface OpenCryptoPayLink {
  input: string;
  receiver: string;
  destination: WalletDestination;
}

const ACTION_TILE =
  'grid min-h-[72px] min-w-0 shrink-0 content-start justify-items-center gap-1 rounded-[16px] px-1 pb-2 pt-[14px] text-center text-sm font-semibold leading-[1.25] break-words [hyphens:auto] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-50';

// Shared by the blocked and live camera footers. The fill is the same blue as dfxBlue-800 at 72%.
export const RECEIVE_TILE = `${ACTION_TILE} border border-dfxGray-500 bg-white text-dfxBlue-800 focus-visible:outline-dfxBlue-800`;

// The columns of the fee choice by its number of options (whole class names, so the CSS build keeps them).
const FEE_GRID: Record<number, string> = { 2: 'grid-cols-2', 3: 'grid-cols-3', 4: 'grid-cols-4' };

// One option of the fee choice on "Check the payment".
const FEE_OPTION =
  'grid min-h-[56px] place-content-center gap-1 rounded-[12px] px-2 text-sm font-semibold leading-[1.43] disabled:cursor-not-allowed disabled:text-dfxGray-700';

const SEND_TILES = 'passkey-camera-tools passkey-send-tiles grid shrink-0 grid-cols-4 gap-2 px-4 pb-4 pt-2';
// The same row with three tiles (Add wallet: Paste, Enter, Choose type).
const SEND_TILES_3 = 'passkey-camera-tools passkey-send-tiles grid shrink-0 grid-cols-3 gap-2 px-4 pb-4 pt-2';

export const TILE_ICON = 'block h-6 w-6 shrink-0';

function BankMark(): JSX.Element {
  return (
    <svg
      viewBox="0 0 24 24"
      className={TILE_ICON}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M3 10l9-6 9 6M5 10v8M19 10v8M9 10v8M15 10v8M3 20h18" />
    </svg>
  );
}

// Width and height come from the layout scrollport, not the host viewport. Layout p-5 is cancelled
// only when the padded column reaches that edge. A phone scrollport (under 640px) runs the camera
// through the bottom edge; the tiles keep their own 16px inset. A desk scrollport starts the page
// 24px down and stops the camera 24px above the bottom. A negative margin-bottom removes page
// padding that would otherwise stick out past that edge and grow a scrollbar.
const CAMERA_DESK_INSET = 24;
const CAMERA_PHONE_MAX_WIDTH = 640;
const CAMERA_SURFACE =
  'relative flex min-h-0 w-full flex-col overflow-hidden text-dfxBlue-800 max-sm:rounded-none sm:rounded-[20px]';
// Inside a sheet no scrollport is measured: the surface takes this height, so the stage (a size container) has one.
const CAMERA_CONTAINED = 'h-[min(560px,70dvh)] rounded-[20px]';

// Only the camera stage shrinks. Tiles and notices stay at their content height below it.
// On a desk the dark stage is inset by the same 16px the notices and the tile row already use,
// so the panel lines up with them. A phone stays full-bleed.
const CAMERA_STAGE =
  'passkey-camera-stage relative flex min-h-0 w-full flex-1 flex-col overflow-hidden bg-[#04121f] text-white [container-type:size] sm:mx-4 sm:w-auto sm:rounded-[20px]';
const CAMERA_FINDER_LAYER = 'passkey-camera-finder pointer-events-none absolute inset-0 z-[1] overflow-hidden';
const CAMERA_FINDER =
  'absolute left-1/2 top-1/2 aspect-square w-[min(236px,64cqh,64cqw)] -translate-x-1/2 -translate-y-1/2 rounded-[22px] sm:w-[min(220px,40cqh)]';
const CAMERA_HINT =
  'passkey-camera-hint absolute inset-x-4 bottom-4 z-10 text-center text-sm font-semibold leading-[1.3]';

function cameraPx(value: number): string {
  return `${Math.round(value)}px`;
}

function paddedColumn(panel: HTMLElement, scroll: HTMLElement): HTMLElement | null {
  let node = panel.parentElement;
  while (node) {
    if (node.classList.contains('p-5')) return node;
    if (node === scroll) return null;
    node = node.parentElement;
  }
  return null;
}

// The left padding of the amount input without the unit button (wallet-transfer.css, `.passkey-amount-field input`).
const AMOUNT_EDGE_PX = 12;

function paddingPx(value: string): number {
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function cameraPhone(scrollRect: Pick<DOMRect, 'width'>): boolean {
  return scrollRect.width < CAMERA_PHONE_MAX_WIDTH;
}

// The send page main owns the heading. Only the camera stage mounts this surface, so amount, review
// and the sent result keep the page's own margin. The offset is from the scrollport, not the window:
// a narrow widget inside a wide viewport stays a phone.
export function cameraHeaderStyle(scroll: HTMLElement, host: HTMLElement): { marginTop: string } {
  const scrollRect = scroll.getBoundingClientRect();
  const hostRect = host.getBoundingClientRect();
  const desiredTop = scrollRect.top + (cameraPhone(scrollRect) ? 0 : CAMERA_DESK_INSET);
  const marginTop = paddingPx(getComputedStyle(host).marginTop) + (desiredTop - hostRect.top);
  return { marginTop: cameraPx(marginTop) };
}

function cameraPageHost(panel: HTMLElement): HTMLElement | null {
  const host = panel.closest('main');
  return host instanceof HTMLElement ? host : null;
}

// Measured box for the camera stage only. Amount, review and result do not render this surface.
export function cameraSurfaceStyle(
  scroll: HTMLElement,
  panel: HTMLElement,
): { marginLeft: string; width: string; height: string; maxWidth: string } {
  const scrollRect = scroll.getBoundingClientRect();
  const endInset = cameraPhone(scrollRect) ? 0 : CAMERA_DESK_INSET;
  const height = cameraPx(Math.max(0, scrollRect.bottom - panel.getBoundingClientRect().top - endInset));
  const parent = panel.parentElement;
  const padded = paddedColumn(panel, scroll);
  if (!parent || !padded) return { marginLeft: '0px', width: '100%', height, maxWidth: '100%' };
  const padStyle = getComputedStyle(padded);
  const padLeft = paddingPx(padStyle.paddingLeft);
  const padRight = paddingPx(padStyle.paddingRight);
  const parentRect = parent.getBoundingClientRect();
  const bleedWidth = parentRect.width + padLeft + padRight;
  if (bleedWidth < scrollRect.width - 1) return { marginLeft: '0px', width: '100%', height, maxWidth: '100%' };
  return {
    marginLeft: cameraPx(scrollRect.left - parentRect.left),
    width: cameraPx(scrollRect.width),
    height,
    maxWidth: 'none',
  };
}

// Receive uses the viewport, not the scrollport width: a narrow shell inside a desk viewport stays a desk.
const RECEIVE_PHONE_MEDIA = '(max-width: 639px)';
const RECEIVE_DESK_TOP = 24;

function receivePhone(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia(RECEIVE_PHONE_MEDIA).matches;
}

export interface ReceiveMainFrame {
  marginTop: string;
  marginLeft: string;
  marginRight: string;
  width: string;
  height: string;
  maxWidth: string;
}

// Height follows the layout scrollport. On a phone, both inline margins cancel the shell's measured
// padding when that padding is a real length and the padded column reaches the scrollport. One side
// alone shifts a centered column. A borderless or short parent keeps the CSS width. Desk stays inset
// 24px from the scrollport top and does not bleed, even when the scrollport itself is narrow.
export function receiveMainStyle(scroll: HTMLElement, main: HTMLElement): ReceiveMainFrame {
  const scrollRect = scroll.getBoundingClientRect();
  const mainRect = main.getBoundingClientRect();
  const phone = receivePhone();
  const desiredTop = scrollRect.top + (phone ? 0 : RECEIVE_DESK_TOP);
  const marginTop = paddingPx(getComputedStyle(main).marginTop) + (desiredTop - mainRect.top);
  const frame: ReceiveMainFrame = {
    marginTop: cameraPx(marginTop),
    marginLeft: '',
    marginRight: '',
    width: '',
    height: cameraPx(Math.max(0, scrollRect.bottom - desiredTop)),
    maxWidth: '',
  };
  if (!phone) return frame;
  const parent = main.parentElement;
  const padded = paddedColumn(main, scroll);
  if (!parent || !padded) return frame;
  const padStyle = getComputedStyle(padded);
  const padLeft = paddingPx(padStyle.paddingLeft);
  const padRight = paddingPx(padStyle.paddingRight);
  if (padLeft <= 0 || padRight <= 0) return frame;
  const parentRect = parent.getBoundingClientRect();
  if (parentRect.width + padLeft + padRight < scrollRect.width - 1) return frame;
  return {
    ...frame,
    marginLeft: cameraPx(-padLeft),
    marginRight: cameraPx(-padRight),
    width: cameraPx(scrollRect.width),
    maxWidth: 'none',
  };
}

export function clearReceiveMainFrame(main: HTMLElement | null): void {
  if (!main) return;
  main.style.removeProperty('margin-top');
  main.style.removeProperty('margin-right');
  main.style.removeProperty('margin-bottom');
  main.style.removeProperty('margin-left');
  main.style.removeProperty('width');
  main.style.removeProperty('max-width');
  main.style.removeProperty('height');
}

export function bindReceiveMain(scroll: HTMLElement | null | undefined, main: HTMLElement | null): () => void {
  if (!scroll || !main) return () => undefined;
  const apply = (): void => {
    clearReceiveMainFrame(main);
    const next = receiveMainStyle(scroll, main);
    main.style.marginTop = next.marginTop;
    if (next.marginLeft !== '') main.style.marginLeft = next.marginLeft;
    if (next.marginRight !== '') main.style.marginRight = next.marginRight;
    if (next.width !== '') main.style.width = next.width;
    if (next.maxWidth !== '') main.style.maxWidth = next.maxWidth;
    main.style.height = next.height;
    const overflow = scroll.scrollHeight - scroll.clientHeight;
    main.style.marginBottom = cameraPx(-Math.max(0, overflow));
  };
  apply();
  if (typeof ResizeObserver !== 'function') return () => undefined;
  const observer = new ResizeObserver(apply);
  observer.observe(scroll);
  return () => observer.disconnect();
}

// Amount, review and sent fill the layout scrollport from the stage's own top. The action row's
// padding is the 24px bottom inset. Done uses that measurement at every width, so a short host does
// not keep a 100dvh stage: on a desktop page the stage already starts 24px down, and the measured
// remainder is the old calc(100dvh - 24px) when the scrollport is the viewport. A wide host at least
// 720px tall is a normal desktop window. Amount and review then leave the inline size unset and set
// data-send-desk, which turns the fixed spacers back on for the measured 1280×720 coordinates.
// A negative margin-bottom removes blank scroll below the stage. Taller content is clipped, not scrolled.
// A software keyboard can shrink only the visual viewport on Android, iOS and iPadOS. When scale is 1
// and offsetTop + height clips the scrollport, the stage stops at that visual bottom in layout
// coordinates and the negative margin is cleared so the page can still scroll. Pinch zoom is ignored.
const SEND_DESK_HOST_HEIGHT = 720;

function sendStagePhone(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia(RECEIVE_PHONE_MEDIA).matches;
}

function sendHostIsDesk(scroll: HTMLElement): boolean {
  return !sendStagePhone() && scroll.clientHeight >= SEND_DESK_HOST_HEIGHT;
}

function sendStageMeasures(stage: HTMLElement, desk: boolean): boolean {
  return stage.dataset.testid === 'passkey-send-done' || !desk;
}

// Layout-viewport coordinates: getBoundingClientRect() of the unpanned page, plus the visual
// viewport's own offsetTop. The bottom is offsetTop + height, not height alone, so a browser pan
// keeps the visible edge. Scale other than 1 is pinch zoom and does not clip.
function sendStageFrameBox(scroll: HTMLElement, stage: HTMLElement): { available: number; clipped: boolean } {
  const scrollRect = scroll.getBoundingClientRect();
  const stageRect = stage.getBoundingClientRect();
  const scrollBottom = scrollRect.top + scroll.clientHeight;
  const viewport = window.visualViewport;
  let bottom = scrollBottom;
  let clipped = false;
  if (viewport && viewport.scale === 1 && Math.round(viewport.height) < window.innerHeight) {
    const visualBottom = viewport.offsetTop + viewport.height;
    if (Math.round(visualBottom) < Math.round(scrollBottom)) {
      bottom = visualBottom;
      clipped = true;
    }
  }
  return { available: Math.max(0, bottom - stageRect.top), clipped };
}

export function sendStageMinHeight(scroll: HTMLElement, stage: HTMLElement): string {
  const frame = sendStageFrameBox(scroll, stage);
  const desk = !frame.clipped && sendHostIsDesk(scroll);
  return sendStageMeasures(stage, desk) ? cameraPx(frame.available) : '';
}

export function clearSendStageFrame(stage: HTMLElement | null): void {
  if (!stage) return;
  stage.style.removeProperty('min-height');
  stage.style.removeProperty('max-height');
  stage.style.removeProperty('margin-bottom');
  stage.style.removeProperty('overflow-y');
}

export function bindSendStageFrame(scroll: HTMLElement | null | undefined, stage: HTMLElement | null): () => void {
  if (!scroll || !stage) return () => undefined;
  const apply = (): void => {
    // Drop the previous correction only. Clearing min-height moves the measured top and loops.
    stage.style.marginBottom = '0px';
    const frame = sendStageFrameBox(scroll, stage);
    const desk = !frame.clipped && sendHostIsDesk(scroll);
    if (desk) stage.dataset.sendDesk = '';
    else delete stage.dataset.sendDesk;
    if (!sendStageMeasures(stage, desk)) {
      clearSendStageFrame(stage);
      return;
    }
    const minHeight = cameraPx(frame.available);
    stage.style.minHeight = minHeight;
    const available = Number.parseFloat(minHeight);
    if (stage.scrollHeight > available + 1) {
      stage.style.maxHeight = minHeight;
      stage.style.overflowY = 'hidden';
    } else {
      stage.style.removeProperty('max-height');
      stage.style.removeProperty('overflow-y');
    }
    if (frame.clipped) return;
    const overflow = scroll.scrollHeight - scroll.clientHeight;
    stage.style.marginBottom = cameraPx(-Math.max(0, overflow));
  };
  apply();
  let observer: ResizeObserver | undefined;
  if (typeof ResizeObserver === 'function') {
    observer = new ResizeObserver(apply);
    observer.observe(scroll);
  }
  const viewport = window.visualViewport;
  const onVisual = (): void => apply();
  viewport?.addEventListener('resize', onVisual);
  viewport?.addEventListener('scroll', onVisual);
  return () => {
    observer?.disconnect();
    viewport?.removeEventListener('resize', onVisual);
    viewport?.removeEventListener('scroll', onVisual);
  };
}

function SendStageFrame({
  className,
  testId,
  children,
  scrollRef,
}: {
  className: string;
  testId?: string;
  children: ReactNode;
  scrollRef?: RefObject<HTMLDivElement | null>;
}): JSX.Element {
  const stageRef = useRef<HTMLDivElement>(null);
  const barHidden = useSendPageStep()?.barHidden;
  useLayoutEffect(() => bindSendStageFrame(scrollRef?.current, stageRef.current), [className, scrollRef, barHidden]);
  return (
    <div ref={stageRef} className={`group ${className}`} data-testid={testId}>
      {children}
    </div>
  );
}

export function bindCameraSurface(scroll: HTMLElement | null | undefined, panel: HTMLElement | null): () => void {
  if (!scroll || !panel) return () => undefined;
  // Captured while the panel is still mounted. Cleanup runs after React detaches it, so closest()
  // would no longer see the page main and the heading margin would stick into amount and review.
  const host = cameraPageHost(panel);
  const apply = (): void => {
    // Reset first so the overflow below is the real one, not a correction already applied.
    panel.style.marginBottom = '0px';
    host?.style.removeProperty('margin-top');
    if (host) host.style.marginTop = cameraHeaderStyle(scroll, host).marginTop;
    const next = cameraSurfaceStyle(scroll, panel);
    panel.style.marginLeft = next.marginLeft;
    panel.style.width = next.width;
    panel.style.height = next.height;
    panel.style.maxWidth = next.maxWidth;
    const overflow = scroll.scrollHeight - scroll.clientHeight;
    panel.style.marginBottom = cameraPx(-Math.max(0, overflow));
  };
  apply();
  let observer: ResizeObserver | undefined;
  if (typeof ResizeObserver === 'function') {
    observer = new ResizeObserver(apply);
    observer.observe(scroll);
  }
  let mutationObserver: MutationObserver | undefined;
  if (typeof MutationObserver === 'function' && panel.parentElement) {
    mutationObserver = new MutationObserver(apply);
    mutationObserver.observe(panel.parentElement, { childList: true, subtree: true, characterData: true });
  }
  return () => {
    observer?.disconnect();
    mutationObserver?.disconnect();
    host?.style.removeProperty('margin-top');
  };
}

function CameraSurface({
  children,
  scrollRef,
  className,
  inline,
}: {
  children: ReactNode;
  scrollRef?: RefObject<HTMLDivElement | null>;
  className?: string;
  inline: boolean;
}): JSX.Element {
  // The styles make a `passkey-camera-surface` outside a sheet the whole page in the glass design.
  const kind = inline ? 'passkey-camera-panel' : 'passkey-camera-surface';
  const panelRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => bindCameraSurface(scrollRef?.current, panelRef.current), [scrollRef]);
  return (
    <div
      data-testid="passkey-send-camera"
      ref={panelRef}
      className={`${kind} ${CAMERA_SURFACE}${className ? ` ${className}` : ''}`}
    >
      {children}
    </div>
  );
}

// The receive panel of a Mainnet with Bitcoin and Spark. The EVM address has its own view on the network page
// (passkey-evm-receive.tsx).
type PanelFamily = Exclude<ReceiveFamily, 'evm'>;

export function PasskeyReceivePanel({
  scrollRef,
  families,
  bitcoinLabel,
  receiveIndex,
  readReceive,
  readLightningAddress,
  onReceiveError,
  onBuy,
  buyDisabled = false,
  dfxUnreachable = false,
  spark,
  sparkLabel = 'Lightning',
}: {
  scrollRef?: RefObject<HTMLDivElement | null>;
  // Only the families GET /v1/wallet/config enables.
  families: PanelFamily[];
  bitcoinLabel: string;
  receiveIndex?: number;
  readReceive: (family: 'bitcoin') => string;
  // The wallet's Lightning address, read while the Spark family is open (passkey-lightning-address.tsx).
  readLightningAddress?: () => Promise<LightningAddressState>;
  onReceiveError: (message?: string) => void;
  onBuy?: () => void;
  buyDisabled?: boolean;
  dfxUnreachable?: boolean;
  // What the Spark family shows instead of a derived address: wallet-api's invoice or Spark address.
  spark?: ReactNode;
  // The name of the Spark family's choice: Lightning where wallet-api offers the network Lightning, Spark where it
  // offers only Spark.
  sparkLabel?: 'Lightning' | 'Spark';
}): JSX.Element {
  const { translate } = useSettingsContext();
  const [family, setFamily] = useState<PanelFamily>();
  // The address is only shown for the family and index that produced it. A new index renders
  // nothing until this effect stores that pair, so the previous address never paints.
  const [received, setReceived] = useState<
    { family: PanelFamily; index: number | undefined; address: string } | undefined
  >();
  const readReceiveRef = useRef(readReceive);
  const onReceiveErrorRef = useRef(onReceiveError);
  const stageRef = useRef<HTMLDivElement>(null);
  readReceiveRef.current = readReceive;
  onReceiveErrorRef.current = onReceiveError;

  useEffect(() => {
    if (family === undefined) {
      setReceived(undefined);
      return;
    }
    if (family === 'spark') {
      // Nothing is derived for Spark; an error of the family shown before does not stay.
      setReceived(undefined);
      onReceiveErrorRef.current(undefined);
      return;
    }
    try {
      setReceived({ family, index: receiveIndex, address: readReceiveRef.current(family) });
      onReceiveErrorRef.current(undefined);
    } catch (caught) {
      setReceived(undefined);
      onReceiveErrorRef.current(passkeyMessage(caught));
    }
  }, [family, receiveIndex]);

  const address =
    received !== undefined && received.family === family && received.index === receiveIndex
      ? received.address
      : undefined;

  // The Spark family also offers the wallet's Lightning address once wallet-api answers it registered; the card then
  // shows the one the user chose, with its QR code, copy and share.
  const lightning = useLightningAddress(family === 'spark' ? readLightningAddress : undefined);
  const [lightningChosen, setLightningChosen] = useState(false);
  // Every change of the open family, by a button or by a new list of families, starts again on the Spark address.
  useEffect(() => {
    setLightningChosen(false);
  }, [family]);
  const lightningAddress = lightning?.status === 'registered' ? lightning.address : undefined;
  const shownLightning = lightningChosen && lightningAddress !== undefined;
  const shown = shownLightning ? lightningAddress : address;

  const familyLabel: Record<PanelFamily, string> = {
    bitcoin: bitcoinLabel,
    spark: sparkLabel,
  };
  useEffect(() => {
    if (family !== undefined && families.includes(family)) return;
    // Choose after the desk clears the previous page's notice, so it cannot clear a new receive error.
    setFamily(families.length === 1 ? families[0] : undefined);
  }, [families, family]);

  useReceiveMain(stageRef, scrollRef);

  return (
    <div ref={stageRef} className="passkey-receive-stage" data-testid="passkey-receive-stage">
      {families.length > 1 ? (
        <div className="flex shrink-0 items-center justify-center gap-2 px-5 pb-3">
          {families.map((item) => (
            <button
              key={item}
              type="button"
              aria-pressed={family === item}
              onClick={() => {
                if (item === family) return;
                setFamily(item);
                setReceived(undefined);
              }}
              className={item === family ? CHOICE_ON : CHOICE_OFF}
            >
              {translate('screens/home', familyLabel[item])}
            </button>
          ))}
        </div>
      ) : null}
      {lightningAddress !== undefined && family === 'spark' ? (
        <LightningAddressSwitch lightning={shownLightning} onChange={setLightningChosen} />
      ) : null}
      <ReceiveDeposit
        shown={shown}
        whole={shownLightning}
        notice={
          <>
            <LightningAddressNote state={lightning} />
            {dfxUnreachable ? <ReceiveDfxNotice /> : null}
          </>
        }
        buy={onBuy ? { onClick: onBuy, disabled: buyDisabled || address === undefined } : undefined}
        lead={family === 'spark' && !shownLightning ? spark : undefined}
      />
    </div>
  );
}

// The chips of a choice on the Receive page: the chosen one filled, the others outlined.
export const CHOICE_ON = 'min-h-[44px] rounded-full bg-dfxBlue-800 px-4 py-2 text-sm text-white';
export const CHOICE_OFF =
  'min-h-[44px] rounded-full border border-dfxGray-500 bg-white px-4 py-2 text-sm text-dfxBlue-800';

// DFX could not be reached for a bank purchase: the wallet itself is fine.
export function ReceiveDfxNotice(): JSX.Element {
  const { translate } = useSettingsContext();
  return (
    <DangerNotice
      testId="passkey-receive-dfx"
      title={translate('screens/home', 'DFX could not be reached')}
      hint={translate('screens/home', 'Your wallet is fine. Try again in a moment.')}
    />
  );
}

// The Receive page fits its stage to the viewport (receiveMainStyle); the stage's <main> is framed while it shows.
export function useReceiveMain(
  stageRef: RefObject<HTMLDivElement | null>,
  scrollRef: RefObject<HTMLDivElement | null> | undefined,
): void {
  useLayoutEffect(() => {
    const main = stageRef.current?.closest('main');
    if (!(main instanceof HTMLElement)) return undefined;
    const stop = bindReceiveMain(scrollRef?.current, main);
    return () => {
      stop();
      clearReceiveMainFrame(main);
    };
  }, [scrollRef, stageRef]);
}

// The deposit card of the Receive page, the same for every network: the QR code of exactly the text that Copy and Share
// hand over (for a Lightning address `name@domain` the https payment link of its LNURL instead,
// `https://<app host>/pl?lightning=LNURL1…`, as Lnurl.addressToPaymentLink builds it: a phone camera opens the page,
// a Lightning wallet reads the parameter), that text below it (an address in groups of four, a Lightning address whole), and the tiles
// Copy, Share (where the browser shares) and, where the network has one, Bank purchase. `notice` stands between the card
// and the tiles. Another text is not on the clipboard: the feedback of the text copied before goes before it paints.
// `lead` stands first, above the card (the Spark family's invoice or Spark address).
export function ReceiveDeposit({
  shown,
  whole,
  notice,
  buy,
  lead,
  sign,
  request,
  amount,
  locked = false,
}: {
  shown: string | undefined;
  whole: boolean;
  notice?: ReactNode;
  // The address is not to be handed on now (a device still checks it, or showed another one): no code is drawn, Copy and
  // Share are off, and nothing says that it was copied.
  locked?: boolean;
  // Glass design only: the sign of the network in the code, the asked amount, whose payment link Copy and Share then
  // hand over, and the row that asks for one.
  sign?: QrSign;
  request?: ReceiveRequest;
  amount?: ReactNode;
  buy?: { onClick: () => void; disabled: boolean };
  lead?: ReactNode;
}): JSX.Element {
  const { translate } = useSettingsContext();
  const { copy, feedback: copied, reset: resetCopied } = useCopyFeedback();
  const resetCopiedRef = useRef(resetCopied);
  resetCopiedRef.current = resetCopied;
  useLayoutEffect(() => {
    resetCopiedRef.current();
  }, [shown, request?.payload, locked]);
  const share = (navigator as Partial<Pick<Navigator, 'share'>>).share;
  const glass = useContext(GlassDesignContext);
  // The whole sentence for screen readers, without taking room from the fitted page (the button shows it).
  const status = (
    <CopyStatus
      feedback={copied}
      text={(key) => translate('screens/home', key)}
      testId="passkey-receive-copy-status"
      className="sr-only"
    />
  );
  // The glass design buys from the selection behind Receive, so it has no Bank purchase here.
  if (glass) {
    return (
      <div className="passkey-receive-fit">
        {lead}
        {shown !== undefined ? (
          <PasskeyReceiveCode
            address={shown}
            whole={whole}
            sign={sign}
            request={request}
            copied={copied}
            locked={locked}
            onCopy={() => void (request ? copy(request.payload, PAYMENT_REQUEST_COPIED) : copy(shown, ADDRESS_COPIED))}
            notice={notice}
          />
        ) : (
          notice
        )}
        {amount}
        {status}
      </div>
    );
  }
  return (
    <div className="passkey-receive-fit">
      {lead}
      {shown !== undefined ? (
        <div className="passkey-receive-card" data-testid="passkey-receive-card">
          <div className="passkey-receive-qr" data-testid="passkey-receive-qr">
            {shown !== '' && !locked ? (
              <QrBasic data={whole ? Lnurl.addressToPaymentLink(shown) : shown} frame={false} />
            ) : null}
          </div>
          {whole ? (
            <p
              className="passkey-receive-address passkey-receive-lightning"
              data-testid="passkey-receive-address"
              aria-label={shown}
            >
              <span>{shown}</span>
            </p>
          ) : (
            <p className="passkey-receive-address" data-testid="passkey-receive-address" aria-label={shown}>
              {addressGroups(shown).map((group, index) => (
                <span key={`${index}:${group}`}>{group}</span>
              ))}
            </p>
          )}
        </div>
      ) : null}
      {notice}
      <div
        className="passkey-receive-tiles justify-center"
        data-columns={(buy ? 1 : 0) + (shown !== undefined && typeof share === 'function' ? 2 : 1)}
      >
        {shown !== undefined ? (
          <button
            type="button"
            onClick={() => void copy(shown, ADDRESS_COPIED)}
            disabled={locked}
            className={`passkey-receive-tile ${RECEIVE_TILE}`}
          >
            <svg
              viewBox="0 0 24 24"
              className={TILE_ICON}
              fill="none"
              stroke="currentColor"
              strokeWidth="1.75"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M9 9h10v10H9zM5 15V5h10" />
            </svg>
            {/* The tile says the result: the receive page is fitted to the viewport, no room for a line. */}
            {translate('screens/home', copied === undefined ? 'Copy' : copied.ok ? 'Copied' : COPY_REFUSED_TILE)}
          </button>
        ) : null}
        {shown !== undefined && typeof share === 'function' ? (
          <button
            type="button"
            onClick={() => void share.call(navigator, { text: shown }).catch(() => undefined)}
            disabled={locked}
            className={`passkey-receive-tile ${RECEIVE_TILE}`}
          >
            <svg
              viewBox="0 0 24 24"
              className={TILE_ICON}
              fill="none"
              stroke="currentColor"
              strokeWidth="1.75"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M12 3v12M8 7l4-4 4 4M5 12v7a1 1 0 001 1h12a1 1 0 001-1v-7" />
            </svg>
            {translate('screens/home', 'Share')}
          </button>
        ) : null}
        {buy ? (
          <button
            type="button"
            onClick={buy.onClick}
            disabled={buy.disabled}
            className={`passkey-receive-tile ${RECEIVE_TILE}`}
          >
            <BankMark />
            {translate('screens/home', 'Bank purchase')}
          </button>
        ) : null}
      </div>
      {status}
    </div>
  );
}

// The line under a copy control that says what was copied, or that the clipboard refused it (useCopyFeedback). It is
// always in the page, so a screen reader announces each new text (a polite live region; no role status, which "Payment
// sent" already is), and it keeps its height while empty, so the page does not jump.
export function CopyStatus({
  feedback,
  text,
  testId,
  className = '',
}: {
  feedback: CopyFeedback | undefined;
  text: (key: string) => string;
  testId: string;
  className?: string;
}): JSX.Element {
  return (
    <p
      aria-live="polite"
      data-testid={testId}
      className={`min-h-[1.25rem] text-center text-sm leading-[1.43] ${
        feedback?.ok === false ? 'text-dfxRed-100' : 'text-dfxBlue-800'
      } ${className}`}
    >
      {feedback ? text(feedback.text) : ''}
    </p>
  );
}

type SendStage = 'camera' | 'amount' | 'preparing' | 'review' | 'submitting' | 'review-error' | 'send-failed' | 'done';
export type CameraState = 'live' | 'denied' | 'no-camera' | 'insecure' | 'unavailable';

// The text of a camera that cannot scan for a reason no permission can change. Denied has its own block with
// Allow camera; live has none.
export const CAMERA_STATE_TEXT: Record<Exclude<CameraState, 'live' | 'denied'>, string> = {
  insecure: SCAN_INSECURE,
  'no-camera': SCAN_NO_CAMERA,
  unavailable: SCAN_UNAVAILABLE,
};

// Why this page cannot open a camera before it asks for one. A page without a secure context (plain HTTP) has no
// `navigator.mediaDevices` at all; a secure page without it, or without getUserMedia, runs in a browser or webview
// that has no camera access for pages.
export function cameraSupport(
  devices: MediaDevices | undefined,
  secureContext: boolean | undefined,
): 'insecure' | 'unavailable' | undefined {
  if (devices?.getUserMedia !== undefined) return undefined;
  return secureContext === false ? 'insecure' : 'unavailable';
}

// A refused getUserMedia: no camera at all (or none that fits) is not a question of permission. Everything else
// (NotAllowedError, SecurityError, a camera in use) can change, so it offers Allow camera again.
export function cameraErrorState(error: unknown): 'no-camera' | 'denied' {
  const name = (error as { name?: unknown } | null | undefined)?.name;
  return name === 'NotFoundError' || name === 'OverconstrainedError' ? 'no-camera' : 'denied';
}

// A frame is stale once the scan effect has stopped or stopScan has cancelled it.
export function scanFrameStale(alive: boolean, cancelled: boolean): boolean {
  return !alive || cancelled;
}

// Continue stays disabled while the field is empty. A click still has to ignore an empty value.
export function acceptEnteredAddress(address: string | undefined, select: (value: string) => void): void {
  if (address !== undefined) select(address);
}

function enteredDestination(value: string): string | undefined {
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
}

// Done renders only with both the submission result and the review it belongs to.
export function readySendDone(
  stage: PanelStage,
  result: SendResult | undefined,
  review: SendReview | undefined,
): { result: SendResult; review: SendReview } | undefined {
  if (stage !== 'done') return undefined;
  if (result === undefined) return undefined;
  if (review === undefined) return undefined;
  return { result, review };
}

function sendStepHeading(stage: PanelStage): { heading: 'Send' | 'Check the payment' | null; inset: boolean } {
  if (stage === 'done') return { heading: null, inset: true };
  if (stage === 'review' || stage === 'submitting' || stage === 'review-error' || stage === 'send-failed') {
    return { heading: 'Check the payment', inset: true };
  }
  if (stage === 'camera') return { heading: 'Send', inset: false };
  return { heading: 'Send', inset: true };
}

export function DangerNotice({
  title,
  hint,
  testId,
  extra,
}: {
  title: string;
  hint?: string;
  testId?: string;
  extra?: string;
}): JSX.Element {
  return (
    <div
      role="alert"
      data-testid={testId}
      className="passkey-danger-notice grid w-full grid-cols-[auto_1fr] items-start gap-3 rounded-[16px] bg-[#f7ecef] p-3 text-left text-[#ae445f]"
    >
      <svg
        viewBox="0 0 24 24"
        className="mt-0.5 h-5 w-5 shrink-0"
        aria-hidden="true"
        focusable="false"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <circle cx="12" cy="12" r="9" />
        <path d="M12 8v4m0 4h.01" />
      </svg>
      <div className="min-w-0">
        <strong className="mb-1 block text-base font-semibold leading-[24px]">{title}</strong>
        {hint ? <p className="text-sm font-normal leading-[20px] text-dfxBlue-800">{hint}</p> : null}
        {extra ? <p className="mt-1 text-sm font-normal leading-[20px] text-dfxBlue-800">{extra}</p> : null}
      </div>
    </div>
  );
}

export function GroupedAddress({ address }: { address: string }): JSX.Element {
  return (
    <span className="passkey-review-to font-mono text-sm leading-[1.43] text-dfxBlue-800" aria-label={address}>
      <span className="addr-long">{addressGroups(address).join(' ')}</span>
      <span className="addr-short">{shortMiddle(address)}</span>
    </span>
  );
}

// The page structure every network's Send shares after its amount step (Bitcoin Onchain's PasskeySendPanel, Waystone of
// Testnet): the review of the payment (the amount, its lines, Confirm and send and Back at the foot) and the result
// (the check mark, the heading, the amount, its lines, Done). A network fills in only its own lines.
export const SEND_PRIMARY =
  'min-h-[52px] w-full rounded-[12px] border border-[transparent] bg-dfxBlue-800 px-4 py-2 text-base font-semibold leading-[1.5] text-white disabled:border-dfxGray-400 disabled:bg-dfxGray-400 disabled:text-dfxGray-800';
// Plain text on its ground; the glass design makes it a glass button (`passkey-quiet` in wallet-glass.css).
export const SEND_QUIET =
  'passkey-quiet min-h-[44px] w-full rounded-[12px] border-0 bg-[transparent] px-4 py-1 text-sm font-semibold leading-[1.43] text-dfxBlue-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-dfxBlue-800 disabled:text-dfxGray-800';
export const SEND_FLOW = 'mx-auto flex w-full max-w-[520px] flex-col';
export const SEND_ACTIONS =
  'mt-auto grid gap-2 bg-[linear-gradient(180deg,rgba(255,255,255,0),#ffffff_24%)] pt-4 pb-6 group-data-[send-desk]:mt-0 group-data-[send-desk]:bg-none';

// One line of a review or a result: its label and its value; `testId` names the value.
export type SendLine = { label: string; value: ReactNode; testId?: string };

// `columns`: the grid of a line; a network whose labels are long and whose values are short (amounts) lets both share
// the line, so neither is cut.
export function SendLines({
  lines,
  className = '',
  columns = 'grid-cols-[auto_minmax(0,1fr)]',
}: {
  lines: SendLine[];
  className?: string;
  columns?: string;
}): JSX.Element {
  return (
    <dl className={`overflow-hidden rounded-[16px] bg-dfxGray-300 ${className}`}>
      {lines.map(({ label, value, testId }) => (
        <div
          key={label}
          className={`grid min-h-[44px] ${columns} items-center gap-3 border-t border-dfxGray-400 px-4 py-2 first:border-t-0`}
        >
          <dt className="text-base text-dfxBlue-400">{label}</dt>
          <dd data-testid={testId} className="min-w-0 text-right text-base font-semibold text-dfxBlue-800">
            {value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

// The amount of a review, large and centred; `extra` under it (its value in the display currency).
export function SendAmount({
  value,
  extra,
  tight = false,
}: {
  value: ReactNode;
  extra?: ReactNode;
  tight?: boolean;
}): JSX.Element {
  return (
    <div
      className={`passkey-review-amount grid justify-items-center gap-1 text-center ${tight ? 'pb-0 pt-2' : 'pb-2 pt-4'}`}
    >
      <p className="passkey-review-value font-bold leading-[1.1] tabular-nums text-dfxBlue-800">{value}</p>
      {extra}
    </div>
  );
}

// The review step of a Send: its frame, the heading where the page bar shows none, the network's content and the
// actions at the foot.
export function SendReviewFrame({
  scrollRef,
  heading,
  children,
  actions,
  back,
}: {
  scrollRef?: RefObject<HTMLDivElement | null>;
  heading: ReactNode;
  children: ReactNode;
  // The primary action (Confirm and send, or Try again) and the way back under it.
  actions: ReactNode;
  back: ReactNode;
}): JSX.Element {
  return (
    <SendStageFrame
      scrollRef={scrollRef}
      className={`${SEND_FLOW} passkey-send-review gap-4 [container-type:inline-size] data-[send-desk]:min-h-0`}
      testId="passkey-send-review"
    >
      {heading}
      {children}
      <div className={`passkey-review-actions ${SEND_ACTIONS}`}>
        {actions}
        {back}
      </div>
    </SendStageFrame>
  );
}

// The review of Bitcoin's send: the frame above, or the screen of the glass design with its cards on top, where the page
// bar holds the one way back.
function ReviewFrame({
  glass,
  cards,
  ...frame
}: Parameters<typeof SendReviewFrame>[0] & { glass: boolean; cards: ReactNode }): JSX.Element {
  return glass ? (
    <SendReviewScreen heading={frame.heading} cards={cards} actions={frame.actions}>
      {frame.children}
    </SendReviewScreen>
  ) : (
    <SendReviewFrame {...frame} />
  );
}

// A value of a result line (recipient, transaction) shown in full on every screen: it wraps inside its column and is
// never cut or shortened, as the review shows it.
export const SEND_FULL_VALUE = 'block min-w-0 font-mono text-sm font-normal leading-[1.43]';

// The recipient of a result, as every network's result line shows it: the whole address in groups of four, wrapped
// between the groups (and inside one only where a group alone does not fit).
export function SendDoneAddress({
  address,
  testId = 'passkey-send-done-to',
}: {
  address: string;
  testId?: string;
}): JSX.Element {
  return (
    <span data-testid={testId} className={`${SEND_FULL_VALUE} break-words`} aria-label={address}>
      {addressGroups(address).join(' ')}
    </span>
  );
}

// The transaction of a result with its Copy button, as every network's result line shows it: the whole ID.
export function SendTxid({
  txid,
  copied,
  onCopy,
  testId = 'passkey-send-txid',
}: {
  txid: string;
  copied: boolean;
  onCopy: () => void;
  testId?: string;
}): JSX.Element {
  const { translate } = useSettingsContext();
  return (
    <span className="flex min-w-0 items-center justify-end gap-2">
      <span data-testid={testId} className={`${SEND_FULL_VALUE} break-all`} title={txid}>
        {txid}
      </span>
      <button
        type="button"
        aria-label={translate('screens/home', 'Copy transaction ID')}
        onClick={onCopy}
        className="grid h-9 w-9 shrink-0 place-items-center rounded-[12px] text-dfxBlue-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-dfxBlue-800"
      >
        <svg
          viewBox="0 0 24 24"
          className={TILE_ICON}
          fill="none"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
          data-testid={copied ? 'passkey-send-copied-icon' : undefined}
        >
          {/* A check while the copy is confirmed, the copy mark otherwise. */}
          <path d={copied ? 'M5 12l5 5 9-10' : 'M9 9h10v10H9zM5 15V5h10'} />
        </svg>
      </button>
    </span>
  );
}

// The result of a Send: the check mark, the heading (it takes the focus), the amount, the network's lines and Done.
export function SendDoneFrame({
  scrollRef,
  headingRef,
  headingId,
  title,
  notFinal,
  amount,
  extra,
  notice,
  lines,
  after,
  doneLabel,
  onDone,
}: {
  scrollRef?: RefObject<HTMLDivElement | null>;
  headingRef?: RefObject<HTMLHeadingElement | null>;
  headingId?: string;
  title: string;
  // The payment was sent and its outcome is open, or it is being or was cancelled: no check mark.
  notFinal?: boolean;
  amount: ReactNode;
  extra?: ReactNode;
  notice?: ReactNode;
  lines: SendLine[];
  after?: ReactNode;
  doneLabel: string;
  onDone: () => void;
}): JSX.Element {
  return (
    <SendStageFrame
      scrollRef={scrollRef}
      className={`${SEND_FLOW} passkey-send-done data-[send-desk]:justify-center`}
      testId="passkey-send-done"
    >
      <div className="passkey-send-done-content grid grid-cols-1 flex-1 place-content-center justify-items-center gap-2 px-0 text-center [container-type:inline-size] group-data-[send-desk]:flex-none group-data-[send-desk]:place-content-start">
        {notFinal ? null : (
          <span className="grid h-[72px] w-[72px] place-items-center rounded-full bg-[#e9f7ef] text-dfxGreen-300">
            <svg
              viewBox="0 0 24 24"
              className="passkey-send-done-check h-9 w-9"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.25"
            >
              <path d="M5 12l5 5 9-10" />
            </svg>
          </span>
        )}
        <div className="grid justify-items-center gap-1 pb-2 pt-4 text-center">
          <h2
            ref={headingRef}
            id={headingId}
            tabIndex={-1}
            className="text-base font-semibold leading-[1.5] text-dfxBlue-800 focus:outline-none"
          >
            <span role="status">{title}</span>
          </h2>
          <p className="passkey-send-done-amount font-bold leading-[1.1] tabular-nums text-dfxBlue-800">{amount}</p>
          {extra}
        </div>
        {notice}
        <SendLines lines={lines} className="w-full text-left" />
        {after}
      </div>
      <div className={`passkey-send-done-actions ${SEND_ACTIONS}`}>
        <button type="button" className={SEND_PRIMARY} onClick={onDone}>
          {doneLabel}
        </button>
      </div>
    </SendStageFrame>
  );
}

// The texts of the recipient field. Send names a Bitcoin address; Add wallet (passkey-wallets-sheet.tsx) names what a
// wallet can be added from. Every text is an English source, translated on screen.
export interface RecipientCaptureTexts {
  hint: string;
  pasteInvalid: string;
  pasteInvalidHint: string;
  manualTitle: string;
  manualLabel: string;
  cameraOffHint: string;
  cameraState: Record<Exclude<CameraState, 'live' | 'denied'>, string>;
}

export const SEND_RECIPIENT_TEXTS: RecipientCaptureTexts = {
  hint: 'Point the camera at a Bitcoin QR code',
  pasteInvalid: PASTE_INVALID,
  pasteInvalidHint: PASTE_INVALID_HINT,
  manualTitle: 'Enter address',
  manualLabel: 'Bitcoin address',
  cameraOffHint: CAMERA_OFF_HINT,
  cameraState: CAMERA_STATE_TEXT,
};

// The texts of Send while the wallet also pays over Lightning: the field takes an address or an invoice.
export const SEND_RECIPIENT_TEXTS_ANY: RecipientCaptureTexts = {
  ...SEND_RECIPIENT_TEXTS,
  hint: 'Point the camera at a QR code',
  pasteInvalid: 'Nothing to paste',
  pasteInvalidHint: 'Copy an address or an invoice first, or enter it by hand.',
  manualLabel: 'Address or invoice',
};

// The recipient field of Send, shared with Add wallet: the camera stage that reads the first QR code, Paste, Enter (a
// field typed by hand) and the tiles of the host. The camera starts when the field mounts and stops when it hands a
// value on, when the manual entry opens, and when it unmounts, so a host leaves the camera by leaving the field. What it
// reads is handed on as read (trimmed); the host judges it. A host that passes `check` judges it here already: a value
// it names a reason for is not handed on, the reason shows at the Enter field as it is typed and as a notice after a
// scan or a paste, and the camera keeps reading.
//
// `contained` is for a host inside a sheet: the camera stage gets its own height instead of the measured page
// (bindCameraSurface needs the page's scrollport), and Enter shows its field in place of the camera, not in a second
// dialog above the sheet.
export function PasskeyRecipientCapture({
  scrollRef,
  onSelect,
  busy = false,
  contained = false,
  inline = false,
  texts = SEND_RECIPIENT_TEXTS,
  notices,
  tiles,
  tileColumns = 4,
  manualHint,
  multiline = false,
  check,
  onManual,
}: {
  scrollRef?: RefObject<HTMLDivElement | null>;
  onSelect: (value: string) => void;
  busy?: boolean;
  contained?: boolean;
  // With `contained`: one part of a page that goes on around it, so the camera never becomes the page itself.
  inline?: boolean;
  texts?: RecipientCaptureTexts;
  notices?: ReactNode;
  tiles?: ReactNode;
  tileColumns?: 3 | 4;
  manualHint?: string;
  multiline?: boolean;
  // The host's reason why a value cannot be taken (a text of the catalog), or undefined to take it.
  check?: (value: string) => string | undefined;
  // A host with a form of its own for pasting and typing: the camera shows no tiles, and one that cannot scan leads to
  // that form.
  onManual?: () => void;
}): JSX.Element {
  const { translate, locale } = useSettingsContext();
  const glass = useContext(GlassDesignContext) !== null;
  const t = (key: string) => translate('screens/home', key);
  const [manualOpen, setManualOpen] = useState(false);
  const [entry, setEntry] = useState('');
  const [pasteState, setPasteState] = useState<'invalid' | 'unavailable'>();
  // The reason `check` named for the last scanned or pasted value.
  const [rejected, setRejected] = useState<string>();
  const checkRef = useRef(check);
  checkRef.current = check;
  // The last code the camera read that `check` refused; it is not checked again while the camera runs.
  const refusedCodeRef = useRef<string | undefined>(undefined);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraState, setCameraState] = useState<CameraState>('live');
  const enterButtonRef = useRef<HTMLButtonElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | undefined>(undefined);
  const decoderRef = useRef<QrDecoder | undefined>(undefined);
  const frameIdRef = useRef<number | undefined>(undefined);
  const cancelledRef = useRef(true);
  const scanGenRef = useRef(0);
  const pasteGenRef = useRef(0);
  // frame() and a paste keep running after this render, so they have to see a later busy.
  const busyRef = useRef(busy);
  busyRef.current = busy;
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;

  function stopScan(): void {
    scanGenRef.current += 1;
    cancelledRef.current = true;
    refusedCodeRef.current = undefined;
    if (frameIdRef.current !== undefined) {
      cancelAnimationFrame(frameIdRef.current);
      frameIdRef.current = undefined;
    }
    const media = streamRef.current;
    streamRef.current = undefined;
    media?.getTracks().forEach((track) => track.stop());
    const video = videoRef.current;
    if (video) {
      try {
        video.srcObject = null;
      } catch {
        // Some browsers expose a read-only srcObject; the tracks above still stop the camera.
      }
    }
    setCameraOpen(false);
  }

  // Hands a pasted, entered or scanned value on, or keeps it with the reason `check` names.
  function select(value: string): void {
    pasteGenRef.current += 1;
    setPasteState(undefined);
    const reason = checkRef.current?.(value);
    setRejected(reason);
    if (reason !== undefined) return;
    stopScan();
    setManualOpen(false);
    onSelectRef.current(value);
  }

  // Leaving the field stops everything it started: a live camera, a camera or QR reader still awaited (through the
  // generation checks of onScan) and a paste still awaited.
  useEffect(() => {
    return () => {
      scanGenRef.current += 1;
      pasteGenRef.current += 1;
      cancelledRef.current = true;
      if (frameIdRef.current !== undefined) cancelAnimationFrame(frameIdRef.current);
      streamRef.current?.getTracks().forEach((track) => track.stop());
    };
  }, []);

  useEffect(() => {
    if (!cameraOpen) return;
    // onScan sets the reader and the stream before it opens the camera, and the camera stage renders the video with
    // cameraOpen; every way out of that stage runs stopScan first.
    const video = videoRef.current as HTMLVideoElement;
    const decode = decoderRef.current as QrDecoder;
    const media = streamRef.current as MediaStream;
    try {
      video.srcObject = media;
    } catch {
      // Detection can still work when a test browser rejects assigning the stream.
    }
    let alive = true;
    async function frame(): Promise<void> {
      if (scanFrameStale(alive, cancelledRef.current)) return;
      let found: string | undefined;
      try {
        found = await decode(video);
      } catch {
        // A failed frame does not close a camera that can recover on the next one.
      }
      if (scanFrameStale(alive, cancelledRef.current)) return;
      // A code `check` refuses shows its reason and the camera keeps reading. Such a code often stays in view: it is
      // checked once, and it leaves a paste in flight and its notices alone.
      if (found !== undefined && !busyRef.current && found !== refusedCodeRef.current) {
        const reason = checkRef.current?.(found);
        if (reason === undefined) {
          select(found);
          return;
        }
        refusedCodeRef.current = found;
        setRejected(reason);
      }
      frameIdRef.current = requestAnimationFrame(() => void frame());
    }
    try {
      void Promise.resolve(video.play()).catch(() => undefined);
    } catch {
      // Detection is the deciding capability, not autoplay.
    }
    void frame();
    return () => {
      alive = false;
    };
  }, [cameraOpen]);

  async function onPaste(): Promise<void> {
    const generation = ++pasteGenRef.current;
    const clipboard = navigator.clipboard;
    if (clipboard === undefined || clipboard.readText === undefined) {
      setPasteState('unavailable');
      return;
    }
    try {
      const text = await clipboard.readText();
      if (generation !== pasteGenRef.current) return;
      if (busyRef.current) return;
      const trimmed = text.trim();
      if (trimmed === '') {
        setPasteState('invalid');
        return;
      }
      select(trimmed);
    } catch {
      if (generation !== pasteGenRef.current) return;
      setPasteState('unavailable');
    }
  }

  async function onScan(): Promise<void> {
    stopScan();
    const devices = navigator.mediaDevices;
    const unsupported = cameraSupport(devices, (globalThis as { isSecureContext?: boolean }).isSecureContext);
    if (unsupported !== undefined) {
      setCameraState(unsupported);
      return;
    }
    const generation = scanGenRef.current;
    let media: MediaStream;
    try {
      media = await devices.getUserMedia({ video: { facingMode: 'environment' } });
    } catch (error) {
      if (generation !== scanGenRef.current) return;
      setCameraState(cameraErrorState(error));
      return;
    }
    if (generation !== scanGenRef.current) {
      media.getTracks().forEach((track) => track.stop());
      return;
    }
    // Every browser with a camera can scan: its own BarcodeDetector where it reads QR codes, jsQR otherwise.
    const decode = await qrDecoder((globalThis as { BarcodeDetector?: BarcodeDetectorCtor }).BarcodeDetector);
    if (generation !== scanGenRef.current) {
      media.getTracks().forEach((track) => track.stop());
      return;
    }
    decoderRef.current = decode;
    cancelledRef.current = false;
    streamRef.current = media;
    setCameraState('live');
    setCameraOpen(true);
  }

  useEffect(() => {
    void onScan();
  }, []);

  function openManual(): void {
    pasteGenRef.current += 1;
    stopScan();
    setEntry('');
    setRejected(undefined);
    setManualOpen(true);
  }

  function closeManual(): void {
    setManualOpen(false);
    void onScan();
  }

  const primary =
    'min-h-[52px] w-full rounded-[12px] border border-[transparent] bg-dfxBlue-800 px-4 py-2 text-base font-semibold leading-[1.5] text-white disabled:border-dfxGray-400 disabled:bg-dfxGray-400 disabled:text-dfxGray-800';
  const entryField =
    'w-full rounded-[12px] border border-dfxGray-500 bg-white px-4 text-base font-normal leading-[1.5] text-dfxBlue-800 focus-visible:border-dfxBlue-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-dfxBlue-800';
  // The Enter field is checked as it is typed or pasted into: Continue stays off while `check` names a reason.
  const entered = enteredDestination(entry);
  const entryError = entered === undefined ? undefined : check?.(entered);
  const entryDescribedBy = entryError
    ? 'passkey-send-address-error passkey-send-address-hint'
    : 'passkey-send-address-hint';
  const manualForm = (
    <div className="grid gap-4">
      <label className="grid gap-2 text-sm font-semibold leading-[1.43] text-dfxBlue-800">
        {t(texts.manualLabel)}
        {multiline ? (
          <textarea
            autoFocus
            value={entry}
            aria-label={t(texts.manualLabel)}
            aria-describedby={entryDescribedBy}
            aria-invalid={entryError ? true : undefined}
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            data-1p-ignore="true"
            data-lpignore="true"
            data-form-type="other"
            onChange={(event) => setEntry(event.target.value)}
            className={`${entryField} min-h-[120px] break-all py-3 font-mono text-sm`}
          />
        ) : (
          <input
            autoFocus
            value={entry}
            aria-label={t(texts.manualLabel)}
            aria-describedby={entryDescribedBy}
            aria-invalid={entryError ? true : undefined}
            onChange={(event) => setEntry(event.target.value)}
            className={`h-[52px] ${entryField}`}
          />
        )}
      </label>
      {/* A polite live region, there whenever the host checks: it is read once the typing settles, not per key. */}
      {check ? (
        <p
          id="passkey-send-address-error"
          aria-live="polite"
          data-testid="passkey-send-address-error"
          className={entryError ? 'text-sm leading-[1.43] text-[#ae445f]' : 'sr-only'}
        >
          {entryError ? t(entryError) : null}
        </p>
      ) : null}
      <p id="passkey-send-address-hint" className="text-sm leading-[1.43] text-dfxGray-800">
        {manualHint ? t(manualHint) : ''}
      </p>
      <button
        type="button"
        className={`${primary} passkey-manual-submit`}
        disabled={entered === undefined || entryError !== undefined}
        onClick={() => acceptEnteredAddress(entered, select)}
      >
        {t('Continue')}
      </button>
      {contained ? (
        <button
          type="button"
          className="min-h-[44px] w-full rounded-[12px] border-0 bg-[transparent] px-4 py-1 text-sm font-semibold leading-[1.43] text-dfxBlue-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-dfxBlue-800"
          onClick={closeManual}
        >
          {t('Back')}
        </button>
      ) : null}
    </div>
  );

  if (contained && manualOpen) {
    return (
      <div data-testid="passkey-recipient-manual">
        <h3 className="mb-4 text-base font-semibold leading-[1.5]">{t(texts.manualTitle)}</h3>
        {manualForm}
      </div>
    );
  }

  const cameraOff = cameraState !== 'live';

  return (
    <CameraSurface scrollRef={scrollRef} className={contained ? CAMERA_CONTAINED : undefined} inline={inline}>
      <div className={CAMERA_STAGE}>
        {!cameraOff ? (
          <div
            aria-hidden="true"
            data-testid="passkey-send-radial"
            className="passkey-camera-backdrop pointer-events-none absolute inset-0"
          />
        ) : null}
        {cameraOpen ? (
          <video
            ref={videoRef}
            data-testid="passkey-send-scan"
            autoPlay
            muted
            playsInline
            className="passkey-camera-video absolute inset-0 z-0 h-full w-full object-cover"
          />
        ) : null}
        {cameraOff ? (
          <div
            data-testid="passkey-send-camera-off"
            className="passkey-camera-off relative z-10 m-auto grid max-w-[300px] justify-items-center gap-3 px-5 text-center"
          >
            {cameraState !== 'denied' ? (
              <p role="status" className="passkey-camera-text text-base font-semibold leading-[1.3]">
                {t(texts.cameraState[cameraState])}
              </p>
            ) : (
              <>
                <strong className="passkey-camera-text text-base font-semibold">{t(CAMERA_OFF)}</strong>
                <p className="text-sm leading-[1.43]">{t(texts.cameraOffHint)}</p>
                <button
                  type="button"
                  className="min-h-[44px] rounded-[12px] bg-white px-4 text-sm font-semibold text-dfxBlue-800"
                  onClick={() => void onScan()}
                >
                  {t('Allow camera')}
                </button>
              </>
            )}
            {onManual ? (
              <button
                type="button"
                className="min-h-[44px] rounded-[12px] bg-white px-4 text-sm font-semibold text-dfxBlue-800"
                onClick={onManual}
              >
                {t(texts.manualTitle)}
              </button>
            ) : null}
          </div>
        ) : (
          // Every scan page of the glass design's Send says the same, whatever the wallet can pay.
          <p className={CAMERA_HINT}>
            {t(glass && texts === SEND_RECIPIENT_TEXTS ? SEND_RECIPIENT_TEXTS_ANY.hint : texts.hint)}
          </p>
        )}
        {!cameraOff ? (
          <div className={CAMERA_FINDER_LAYER}>
            <div
              aria-hidden="true"
              data-testid="passkey-send-finder"
              className={CAMERA_FINDER}
              style={{ boxShadow: '0 0 0 999px rgba(0, 0, 0, 0.35)' }}
            >
              <i className="absolute left-0 top-0 h-11 w-11 rounded-tl-[22px] border-l-4 border-t-4 border-white" />
              <i className="absolute right-0 top-0 h-11 w-11 rounded-tr-[22px] border-r-4 border-t-4 border-white" />
              <i className="absolute bottom-0 left-0 h-11 w-11 rounded-bl-[22px] border-b-4 border-l-4 border-white" />
              <i className="absolute bottom-0 right-0 h-11 w-11 rounded-br-[22px] border-b-4 border-r-4 border-white" />
            </div>
          </div>
        ) : null}
      </div>
      <div className="passkey-send-notices grid shrink-0 gap-2 px-4" data-testid="passkey-send-scan-notice">
        {notices}
        {pasteState === 'invalid' ? (
          <DangerNotice
            testId="passkey-send-paste-invalid"
            title={t(texts.pasteInvalid)}
            hint={t(texts.pasteInvalidHint)}
          />
        ) : null}
        {pasteState === 'unavailable' ? (
          <DangerNotice testId="passkey-send-paste-unavailable" title={t(PASTE_UNAVAILABLE)} />
        ) : null}
        {rejected !== undefined ? <DangerNotice testId="passkey-send-recipient-invalid" title={t(rejected)} /> : null}
      </div>
      {onManual ? null : (
        <div className={tileColumns === 3 ? SEND_TILES_3 : SEND_TILES} lang={locale}>
          <button
            type="button"
            onClick={() => void onPaste()}
            disabled={busy}
            className={`${RECEIVE_TILE} passkey-send-tile`}
          >
            <svg
              viewBox="0 0 24 24"
              className={TILE_ICON}
              fill="none"
              stroke="currentColor"
              strokeWidth="1.75"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M9 4h6v3H9zM7 5H5v15h14V5h-2" />
            </svg>
            {t('Paste')}
          </button>
          <button
            ref={enterButtonRef}
            type="button"
            onClick={openManual}
            disabled={busy}
            className={`${RECEIVE_TILE} passkey-send-tile`}
          >
            <svg
              viewBox="0 0 24 24"
              className={TILE_ICON}
              fill="none"
              stroke="currentColor"
              strokeWidth="1.75"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M3 7a1 1 0 011-1h16a1 1 0 011 1v10a1 1 0 01-1 1H4a1 1 0 01-1-1zM7 10h.01M11 10h.01M15 10h.01M7 14h10" />
            </svg>
            {t('Enter')}
          </button>
          {tiles}
        </div>
      )}
      {manualOpen ? (
        <div className="passkey-camera-sheet">
          <PasskeySheet title={t(texts.manualTitle)} onClose={closeManual} returnFocus={enterButtonRef.current}>
            {manualForm}
          </PasskeySheet>
        </div>
      ) : null}
    </CameraSurface>
  );
}

export function PasskeySendPanel({
  scrollRef,
  loadFees,
  send,
  resubmit,
  progress,
  submittedRow,
  onDone,
  onLeave,
  onSell,
  sellDisabled = false,
  sellBusy = false,
  network,
  availableSats,
  availableOnly = false,
  reviewStatus,
  reviewDetails,
  settled,
  sentStatus,
  dfxUnreachable = false,
  fiat: fiatNow,
  checkDestination,
  lightning,
  lightningResume = false,
  lightningOpen,
  signing,
  openCryptoPay,
  form = false,
  onFit,
  onReceive,
  live,
  estimatesInReview = false,
}: {
  // The live version of wallet-api's events (useLiveVersion of passkey-live.ts). wallet-api sends no event for new fees
  // and prices: a view that passes it has its fees, its prices and the value of the typed amount read again each time it
  // changes; without it they are read once. An amount typed in a currency keeps its price, and a prepared payment keeps
  // its fee and its currency.
  live?: number;
  // The fees are read with each live version also while a payment is prepared, reviewed or sent: its review offers the
  // newest estimates beside the rate the payment pays, and says when the one of its option moved. Without it a prepared
  // payment is left alone: nothing is read and no answer is taken until the form shows again.
  estimatesInReview?: boolean;
  // A payment a hardware wallet signs: what the review shows while the payment is confirmed, signed and sent, and the
  // Back of that step, which ends the payment instead of leaving it to run behind the page. `onForm`: Back led from the
  // review, or from the outcome of the payment, to the amount form.
  signing?: { note: ReactNode; onBack: () => void; onForm: () => void };
  // wallet-api's row of a submitted payment in the account answer the page reads already (a device account), undefined
  // while that answer does not list it. Absent, the panel reads the row of the open wallet itself (useSubmittedPayment).
  submittedRow?: (txid: string) => WalletBitcoinOutgoing | undefined;
  // Glass design: the page opens on the form with the amount and the address, not on the camera.
  form?: boolean;
  // Glass design: told whether the shown step fills the screen (the frame of Buy and Sell).
  onFit?: (fit: boolean) => void;
  // Glass design, only while the wallet holds nothing: leads to Receive.
  onReceive?: () => void;
  // With wallet-api's destination check on: asks wallet-api what the text is. Absent, the text is taken as the
  // Bitcoin destination unchanged and no request is made, as before.
  checkDestination?: (input: string) => Promise<WalletDestination>;
  // The view that pays a destination of the Spark family (Lightning invoice, Spark address), or shows the unfinished
  // Lightning payments wallet-api lists (no destination). Absent, a Spark answer is shown as unsupported.
  lightning?: (destination: WalletDestination | undefined, back: () => void) => ReactNode;
  // The page opens on the unfinished Lightning payments, not on the camera (the hint of the wallet home led here).
  lightningResume?: boolean;
  // The hint on the camera page that a Lightning payment is unfinished; `show` opens the view above without a
  // destination. Whether there is one is the hint's own reading of wallet-api's list.
  lightningOpen?: (show: () => void) => ReactNode;
  // The view that pays an OpenCryptoPay link with every method it offers. Absent (wallet-api's feature openCryptoPay is
  // off), such a link goes where the destination check sends it.
  openCryptoPay?: (link: OpenCryptoPayLink, back: () => void) => ReactNode;
  scrollRef?: RefObject<HTMLDivElement | null>;
  loadFees: () => Promise<SendFees>;
  send: SendPayment;
  resubmit?: ResubmitPayment;
  progress?: SendProgress;
  onDone: () => void;
  // Leaves the send page as its header's Back does: the Back of a payment that may have been sent.
  onLeave?: () => void;
  onSell?: () => void;
  sellDisabled?: boolean;
  sellBusy?: boolean;
  network?: PasskeyBitcoinNetwork;
  availableSats?: string;
  // `availableSats` is what one payment can send at most, not the balance: the form refuses more in every unit.
  availableOnly?: boolean;
  // A payment that is signed step by step on the review: what the review says of it, above the payment and below it.
  reviewStatus?: ReactNode;
  reviewDetails?: ReactNode;
  // The payment whose submit failed here, once wallet-api lists it as sent: its outcome takes the place of the failure.
  settled?: SendResult;
  // What a view that follows its payment itself knows of it now, for the outcome; null where nothing can be said of it.
  // Undefined: the panel follows the payment in the account of the open wallet (useSubmittedPayment).
  sentStatus?: string | null;
  dfxUnreachable?: boolean;
  // Switch walletFiatValues: the display currency and wallet-api's value route. Without it no fiat value shows.
  fiat?: SendFiat;
}): JSX.Element {
  const glass = useContext(GlassDesignContext) !== null;
  const formFirst = glass && form;
  const { translate, locale } = useSettingsContext();
  const { copy, feedback: copied } = useCopyFeedback();
  const t = (key: string, values?: Record<string, string | number>) => translate('screens/home', key, values);
  // The reason of a refused submit is a text of the code table, translated like the rest of the notice.
  const translatedRefusal = (failure: unknown): string | undefined => {
    const reason = refusalDetail(failure);
    return reason === undefined ? undefined : t(reason);
  };
  const sendPageStep = useSendPageStep();
  const reportSendStep = sendPageStep?.report;
  const setSendBack = sendPageStep?.setBack;
  const [destination, setDestination] = useState(progress?.review.destination ?? '');
  // With walletBtcAmount the user types the amount in BTC (the default) or sats; without it in sats only. The text
  // stays the user's own; only the whole sats it names go to wallet-api.
  const btcAmount = FeatureFlags.walletBtcAmount;
  // Shown texts use the app language's separator; typed text may also use the comma of the browser's languages.
  const separator = decimalSeparator(locale);
  const typed = typedSeparator([locale, ...browserLanguages()]);
  const inputUnit = (input: SendInput): AmountUnit => (btcAmount ? (input.unit ?? 'btc') : 'sats');
  const inputText = (input: SendInput): string =>
    input.amount === 'max' ? '' : amountText(input.amount, inputUnit(input), separator);
  const [unit, setUnit] = useState<AmountUnit>(() =>
    progress === undefined ? (btcAmount ? 'btc' : 'sats') : inputUnit(progress.input),
  );
  const [amount, setAmount] = useState(() => (progress === undefined ? '' : inputText(progress.input)));
  const [sendMax, setSendMax] = useState(progress?.input.amount === 'max');
  // Switch walletFiatAmount (with walletBtcAmount and walletFiatValues): the unit chip also offers the display
  // currencies. `fiatUnit` is the currency the amount is typed in (`unit` then stays BTC, so review and result show
  // BTC), `keptSats` the sats a unit switch converted while the field still holds its text, `frozenSats` the sats
  // Continue asked the review for. Off, none of them is set and the amount step works as before.
  const fiatAmount = FeatureFlags.walletFiatAmount && btcAmount && fiatNow !== undefined;
  const [fiatUnit, setFiatUnit] = useState<WalletCurrency>();
  const [keptSats, setKeptSats] = useState<{ text: string; sats: string }>();
  const [frozenSats, setFrozenSats] = useState<string>();
  // Switch walletUltraFee: Ultra (when wallet-api sends its rate), Fast preselected, no Slow, and the warning for a high
  // custom fee. Off, the fee choice is Fast, Normal and Slow with Normal preselected, as before.
  const ultraFeeOn = FeatureFlags.walletUltraFee;
  // wallet-api's rates the fee choice offers, highest first.
  const presets = ultraFeeOn ? ULTRA_FEE_CHOICES : FEE_CHOICES;
  const [feeRate, setFeeRate] = useState<SendFeeRate>(progress?.input.feeRate ?? defaultFeeChoice(ultraFeeOn));
  // The review whose high custom fee the user confirmed (HIGH_FEE_CONFIRM); a new prepare is a new review.
  const [confirmedHighFee, setConfirmedHighFee] = useState<SendReview>();
  const highFeeId = useId();
  // Switch walletCustomFee: a fourth fee option "Custom" with a field for a rate in sat/vB in steps of 0.1 (0.2, 1.5,
  // 12). `customOpen` is the chosen Custom option (its field shows), `customEntry` the text typed (customFeeEntry);
  // Apply prepares with the rate it names (customFeeRate). Off, the fee choice is the three options of wallet-api's
  // rates.
  const customFeeOn = FeatureFlags.walletCustomFee;
  const restoredCustom = progress !== undefined && isCustomFeeRate(progress.input.feeRate);
  const [customOpen, setCustomOpen] = useState(restoredCustom);
  const [customEntry, setCustomEntry] = useState(
    progress !== undefined && isCustomFeeRate(progress.input.feeRate)
      ? feeRateText(progress.input.feeRate.custom, separator)
      : '',
  );
  // The rate the Custom field names, with the separators the user may type (as for the amount).
  const enteredCustomRate = (entry: string): number | undefined => customFeeRate(entry, typed);
  const customHintId = useId();
  const applyHintId = useId();
  const customErrorId = useId();
  // A refused custom rate shows its sentence at the field (`customError`) and the review keeps the payment of the last
  // valid rate. `reviewStale`: wallet-api refused the new rate after the review of that payment was declined, so the
  // shown payment can no longer be confirmed; Confirm and send stays disabled until a rate is applied again.
  const [customError, setCustomError] = useState<{ text: string; values?: Record<string, string | number> }>();
  const [reviewStale, setReviewStale] = useState(false);
  const customFieldId = useId();
  const [fees, setFees] = useState<SendFees>();
  const [feesFailed, setFeesFailed] = useState(false);
  // wallet-api's estimate of the chosen option that the last prepare ended with (settleEstimate): an estimate that differs
  // from it is a new one. undefined where no estimate was in.
  const [settledEstimate, setSettledEstimate] = useState<number>();
  const [stage, setStage] = useState<PanelStage>(() => {
    if (progress?.status === 'submitting') return 'submitting';
    if (progress?.status === 'done') return 'done';
    // The unfinished Lightning payments were asked for: a kept Bitcoin payment waits behind them (leaveLightning).
    if (lightningResume && lightning) return 'lightning';
    if (progress?.status === 'failed') return 'send-failed';
    return formFirst ? 'amount' : 'camera';
  });
  // A view that passes `live` reads its display currency again on each live version. The form follows it at once; a
  // payment that is prepared, reviewed, being sent or shown with its outcome keeps the currency it was prepared in, so
  // its values never change under the review. Without `live` the currency is the one passed, as before.
  const formShown = stage === 'camera' || stage === 'amount';
  const heldCurrencyRef = useRef(fiatNow?.currency);
  if (live === undefined || formShown || fiatNow === undefined) heldCurrencyRef.current = fiatNow?.currency;
  const heldCurrency = heldCurrencyRef.current;
  const fiat =
    fiatNow !== undefined && heldCurrency !== undefined && heldCurrency !== fiatNow.currency
      ? { ...fiatNow, currency: heldCurrency }
      : fiatNow;
  // What wallet-api answered for the text that is paid over Lightning; undefined for a payment of before.
  const [handover, setHandover] = useState<WalletDestination>();
  const [payLink, setPayLink] = useState<OpenCryptoPayLink>();
  const [checking, setChecking] = useState(false);
  const [destinationError, setDestinationError] = useState<string>();
  // The amount field holds the amount wallet-api read from the code (a BIP-21 amount), until the user changes it.
  const [amountFromCode, setAmountFromCode] = useState(false);
  // The address of a code whose Lightning part is not paid: wallet-api's reason (owner decision of 2026-12-17: never
  // silently; the amount step and "Check the payment" say that it goes on-chain, not over Lightning).
  const [onChainFallback, setOnChainFallback] = useState<SendFallbackReason>();
  const destinationGenRef = useRef(0);
  // Raised by every change of the amount by hand (editAmount).
  const amountEditRef = useRef(0);
  // A refused destination mounts a new recipient field, which starts its camera again.
  const [captureKey, setCaptureKey] = useState(0);
  const [review, setReview] = useState<SendReview | undefined>(progress?.review);
  const [result, setResult] = useState<SendResult | undefined>(
    progress?.status === 'done' ? progress.result : undefined,
  );
  const [sendError, setSendError] = useState<string | undefined>(
    progress?.status === 'failed' ? progress.error : undefined,
  );
  // The failure of a payment that failed after signing: Try again submits its signed transaction again. A restored
  // outcome (remount) carries it only while the payment may have been sent; any other has only its text and no retry.
  const [submitFailure, setSubmitFailure] = useState<unknown>(
    progress?.status === 'failed' ? progress.failure : undefined,
  );
  // A refused prepare that wallet-api calls final (`retryable: false`, for example InsufficientFunds): the same request
  // cannot succeed, so the page offers no Try again; its sentence says what to do.
  const [prepareFinal, setPrepareFinal] = useState(false);
  // The payment prepared again ended as well (prepareEnded): the notice says only that, in one sentence of its own.
  const [endedAgain, setEndedAgain] = useState(false);
  // What can resolve a refused prepare (refusalRemedy): the review keeps the fee choice for 'fee' and 'rate', and Change
  // amount for 'fee' and 'amount', so the screen is never a dead end. 'sent' keeps neither, and no Try again: the payment
  // is out, and every one of them would prepare a second one.
  const [prepareRemedy, setPrepareRemedy] = useState<RefusalRemedy>();
  // The highest amount one payment can send, in sats, where wallet-api names it with its refusal (highestAmountOf).
  const [highestSats, setHighestSats] = useState<string>();
  // The preselected fee that could not pay the amount and the lower option the payment was prepared at instead.
  const [feeFallback, setFeeFallback] = useState<{ from: FeeChoice; to: FeeChoice }>();
  // Whether the person chose the fee (a fee option, Custom, or a restored payment): only the preselected fee falls back.
  const feeChosenRef = useRef(progress !== undefined);
  const [refreshingReview, setRefreshingReview] = useState(false);
  // The fees are read once more before the confirmed payment goes to the device (confirmFresh).
  const [confirming, setConfirming] = useState(false);
  // The review the person confirmed before the payment had to be prepared again (prepareEnded) and what ended it
  // (endedNote), while its new one shows.
  const [endedPayment, setEndedPayment] = useState<{ review: SendReview; note?: string }>();
  // This panel confirmed the payment whose progress the desk reports, so it shows the outcome itself.
  const ownRunRef = useRef(false);
  const decideRef = useRef<((accepted: boolean) => void) | undefined>(undefined);
  const confirmedRef = useRef(false);
  const sendGenerationRef = useRef(0);
  const amountInputRef = useRef<HTMLInputElement>(null);
  // The same field of the glass form, which fits its text by itself.
  const glassAmountRef = useRef<HTMLInputElement>(null);
  // Another step than the form with the amount was shown.
  const formLeft = useRef(false);
  const feeHelpId = useId();
  const reviewHeadingRef = useRef<HTMLHeadingElement>(null);
  const doneHeadingRef = useRef<HTMLHeadingElement>(null);
  const loadFeesRef = useRef(loadFees);
  const progressStatusRef = useRef(progress?.status);
  loadFeesRef.current = loadFees;

  // Back during submitting can reopen the scanner before the payment ends. Done and send-failed leave the camera stage
  // like every other way out: the stage change unmounts the recipient field, whose cleanup stops a live camera and,
  // through the generation checks of its onScan, a camera or QR reader that is still awaited; a paste still awaited is
  // dropped as well.
  useEffect(() => {
    if (progress?.status === 'done' && progressStatusRef.current === 'submitting') {
      restoreFeeRate(progress.input.feeRate);
      setSendMax(progress.input.amount === 'max');
      setUnit(inputUnit(progress.input));
      setFiatUnit(undefined);
      setAmount(inputText(progress.input));
      setReview(progress.review);
      setResult(progress.result);
      setSendError(undefined);
      setStage('done');
    } else if (
      progress?.status === 'failed' &&
      progressStatusRef.current === 'submitting' &&
      // prepareSend of this panel prepares that payment again and shows the new review.
      !(progress.ended && ownRunRef.current)
    ) {
      restoreFeeRate(progress.input.feeRate);
      setSendMax(progress.input.amount === 'max');
      setUnit(inputUnit(progress.input));
      setFiatUnit(undefined);
      setAmount(inputText(progress.input));
      setReview(progress.review);
      setResult(undefined);
      setSendError(progress.error);
      // The page that submitted it knows its failure itself; a page opened meanwhile takes the kept one.
      if (progress.failure !== undefined) setSubmitFailure(progress.failure);
      setStage('send-failed');
    }
    progressStatusRef.current = progress?.status;
  }, [progress]);

  useEffect(() => {
    if (settled === undefined || stage !== 'send-failed') return;
    setSendError(undefined);
    setSubmitFailure(undefined);
    setResult(settled);
    setStage('done');
  }, [settled?.txid, stage]);

  // Every read of the fees: the one of opening the panel, the one of each live version, the one before a prepare and the
  // one before the confirmation of a payment a device signs. Of reads that overtake each other the one asked last counts;
  // a failed one keeps the fees already shown. Answers the fees that count then, so a read that a later one overtook
  // hands on the later fees, never its own; it fails only while nothing newer is in. `during`: the fees that counted
  // since the running prepare started, kept only until that prepare is settled or given up. `owed`: a live read that
  // failed, or one that was ended on its way, is asked again when the form shows next.
  const feeReads = useRef<{ asked: number; shown: number; owed: boolean; fees?: SendFees; during?: SendFees[] }>({
    asked: 0,
    shown: 0,
    owed: false,
  });
  // The fees as they were last answered: fees that only the safety poll brought, in place of others shown, are logged as
  // a defect of the event path (noteNews; CONTRIBUTING.md, hard rule on events, point 6).
  const feeNews = useRef<string | undefined>(undefined);
  async function readFees(polled = false): Promise<SendFees | undefined> {
    const reads = feeReads.current;
    const own = ++reads.asked;
    try {
      const next = await loadFeesRef.current();
      if (own > reads.shown) {
        Object.assign(reads, { shown: own, fees: next });
        reads.during?.push(next);
        noteNews(feeNews, JSON.stringify(next), polled);
        setFees(next);
        setFeesFailed(false);
      }
    } catch (error) {
      if (own > reads.shown) throw error;
    }
    return reads.fees;
  }
  // Ends every read on its way: none of their answers counts.
  function dropFeeReads(): void {
    const reads = feeReads.current;
    if (reads.shown < reads.asked) reads.owed = true;
    reads.shown = reads.asked;
  }
  function feesUnread(): void {
    if (feeReads.current.fees === undefined) setFeesFailed(true);
  }

  useEffect(() => {
    readFees().catch(feesUnread);
    return () => {
      dropFeeReads();
      feeReads.current.during = undefined;
      sendGenerationRef.current += 1;
      decideRef.current?.(false);
      decideRef.current = undefined;
    };
  }, []);

  // The fees with each new live version (`live`, `estimatesInReview`): the version they were asked for last, and the one
  // whose fees are in.
  const feesVersion = useRef({ asked: live, shown: live });
  useEffect(() => {
    const reads = feeReads.current;
    const version = feesVersion.current;
    if (live === undefined || (version.asked === live && !(reads.owed && formShown))) return;
    if (!formShown && !estimatesInReview) return;
    const polled = version.shown !== live && liveVersionPolled();
    version.asked = live;
    reads.owed = false;
    readFees(polled).then(
      () => {
        if (version.asked === live && !reads.owed) version.shown = live;
      },
      () => {
        reads.owed = true;
        feesUnread();
      },
    );
  }, [live, stage]);

  // The prices of one bitcoin in the display currencies (switch walletFiatAmount), asked on the amount step only. An
  // amount that stands in a currency holds them: its BTC never move under the user's hands.
  const prices = useBtcPrices(
    fiat,
    fiatAmount && (stage === 'amount' || stage === 'preparing'),
    live,
    fiatUnit !== undefined && amount !== '',
  );
  const priceOf = (currency: WalletCurrency): string | undefined => prices[currency]?.price;
  const entryUnit: EntryUnit = fiatUnit ?? unit;
  const units = fiatAmount
    ? entryUnits((fiat as SendFiat).currency, (currency) => priceOf(currency) !== undefined)
    : [];
  const liveSats = sendMax
    ? 'max'
    : fiatAmount
      ? keptSats !== undefined && keptSats.text === amount
        ? keptSats.sats
        : entrySats(amount, entryUnit, fiatUnit && priceOf(fiatUnit), typed)
      : amountSats(amount, unit, typed);
  // The sats are fixed when Continue asks for the review: review, a change of the fee and Try again use them, never a
  // new conversion at a later price.
  const satsAmount = frozenSats !== undefined && stage !== 'amount' ? frozenSats : liveSats;
  // With the switch the amount step refuses more than the balance in every unit (wallet-api still decides the rest).
  const overBalance = (fiatAmount || availableOnly) && stage === 'amount' && exceedsBalance(liveSats, availableSats);
  // An amount below the dust limit of the recipient's output type cannot be sent: it is refused here, not at prepare,
  // in every unit (the sats the typed amount names).
  const dustLimit = destination.trim() === '' ? undefined : recipientDustLimit(destination.trim(), network);
  const dust = belowDust(liveSats, dustLimit);
  const dustId = useId();
  // The amount field is described by the dust message and the missing fee estimates, whichever shows.
  const amountDescribedBy = [dust ? dustId : '', feesFailed ? feeHelpId : ''].filter(Boolean).join(' ') || undefined;
  const canContinue =
    destination.trim() !== '' && satsAmount !== undefined && stage === 'amount' && !overBalance && !dust;
  // The unit is passed along only with the switch on, so a request without it stays as it was.
  const unitInput = btcAmount ? { unit } : {};

  // Amounts of wallet-api (whole sats) in the unit the user chose; anything that is no whole number stays in sats.
  function shownAmount(sats: number | string): string {
    const btc = unit === 'btc' ? btcText(sats, separator) : undefined;
    return btc === undefined ? `${sats} ${t('sats')}` : `${btc} BTC`;
  }

  function enterIn(to: EntryUnit): void {
    const kept = keptSats !== undefined && keptSats.text === amount ? keptSats.sats : undefined;
    const switched = switchEntryUnit(amount, entryUnit, to, priceOf, separator, typed, kept);
    setAmount(switched.text);
    setKeptSats(switched.sats === undefined ? undefined : { text: switched.text, sats: switched.sats });
    setFiatUnit(isFiatUnit(to) ? to : undefined);
    setUnit(isFiatUnit(to) ? 'btc' : to);
  }

  function switchUnit(): void {
    if (fiatAmount) {
      enterIn(nextEntryUnit(entryUnit, units));
      return;
    }
    const next: AmountUnit = unit === 'btc' ? 'sats' : 'btc';
    setAmount(switchAmountUnit(amount, unit, next, separator, typed));
    setUnit(next);
  }

  const goToScanRef = useRef(goToScan);
  const leaveLightningRef = useRef(leaveLightning);
  const backToAmountRef = useRef(backToAmount);
  const signingBackRef = useRef(signing?.onBack);
  // The Back of the Lightning view while it shows (passkey-send-back.ts): it ends a payment the view holds open before
  // it goes back to the camera. Without it the header goes back to the camera.
  const lightningBackRef = useRef<(() => void) | undefined>(undefined);
  const registerLightningBack = useCallback((back: (() => void) | undefined) => {
    lightningBackRef.current = back;
  }, []);

  useEffect(() => {
    if (stage === 'amount' || stage === 'preparing') {
      // The glass form opens without the keyboard; a return to it leads to the amount.
      if (!glass) amountInputRef.current?.focus();
      else if (formLeft.current) glassAmountRef.current?.focus();
      return;
    }
    formLeft.current = true;
    if (stage === 'review' || stage === 'review-error' || stage === 'send-failed') reviewHeadingRef.current?.focus();
    else if (stage === 'done') doneHeadingRef.current?.focus();
  }, [stage, glass]);

  useLayoutEffect(() => {
    const next = sendStepHeading(stage);
    reportSendStep?.(glass && stage === 'camera' ? 'Scan' : next.heading, { inset: next.inset });
  }, [stage, reportSendStep, glass]);

  // The pages of the glass design fill the screen like Buy and Sell; the camera and Lightning keep their own frame.
  useLayoutEffect(() => {
    onFit?.(glass && stage !== 'camera' && stage !== 'lightning' && stage !== 'openCryptoPay');
  }, [stage, glass]);
  useLayoutEffect(() => () => onFit?.(false), []);

  useLayoutEffect(() => {
    if (!reportSendStep) return undefined;
    return () => reportSendStep(undefined);
  }, [reportSendStep]);

  // The value of the typed amount in the display currency (switch walletFiatValues), asked only on the amount step:
  // none while the amount is empty or no whole number, or Send everything is on (`max` is no amount of sats; the glass
  // design asks for the value of the balance then). Which amounts wallet-api values is its decision; a refusal shows
  // nothing.
  const amountFiat = useFiatValue(
    fiat,
    (stage === 'amount' || stage === 'preparing') && fiatUnit === undefined
      ? satsAmount !== 'max'
        ? satsAmount
        : glass
          ? availableSats
          : undefined
      : undefined,
    live,
  );
  // Glass design: Send everything shows the balance in the field, in the unit the amount is typed in.
  const maxText =
    (availableSats === undefined || !/^\d+$/.test(availableSats)
      ? undefined
      : fiatUnit
        ? satsToFiat(availableSats, priceOf(fiatUnit), separator, 'down')
        : amountText(availableSats, unit, separator)) ?? '';
  // wallet-api's value of the fee below it (glass design), marked like every value whose price is not current.
  const feeFiat = (shown: { fee: string; stale: boolean }) => (
    <small className="passkey-send-fee-fiat" data-testid="passkey-send-fee-fiat">
      {formatFiatValue(shown.fee, (fiat as SendFiat).currency, locale)}
      {shown.stale ? (
        <span className="block" data-testid="passkey-review-fee-fiat-stale">
          {t(PRICES_NOT_CURRENT)}
        </span>
      ) : null}
    </small>
  );
  const fiatOf = (shown: SendReview) => (fiat ? reviewFiat(shown.fiat, fiat.currency) : undefined);
  // A test value of wallet-api (`testValue`) carries the hint of the wallet card below it, and a value whose price is
  // not current (wallet-api's `stale`) the mark the portfolio chart shows for such prices (DFXswiss/app#2106).
  const fiatLine = (value: string, testValue: boolean, className: string, testId: string, stale: boolean) => (
    <p className={`${className} text-sm leading-[1.43] tabular-nums text-dfxGray-800`} data-testid={testId}>
      {formatFiatValue(value, (fiat as SendFiat).currency, locale)}
      {testValue ? (
        <span className="block" data-testid={`${testId}-test`}>
          {t(TEST_VALUE_HINT)}
        </span>
      ) : null}
      {stale ? (
        <span className="block" data-testid={`${testId}-stale`}>
          {t(PRICES_NOT_CURRENT)}
        </span>
      ) : null}
    </p>
  );

  // A payment that may have been sent never leads back to the filled form: a new payment could be made from it while the
  // kept one is confirmed. Back leaves the page, which shows the kept payment with Try again when it opens again.
  // `kept` stays while the page shows Lightning in front of it (scanLightning, showLightning): every way out of those
  // steps leads back to the kept payment, and no Bitcoin destination is taken there.
  const kept = submitFailureCode(submitFailure) === 'submit-unknown';
  const mayBeSent = stage === 'send-failed' && kept;

  useLayoutEffect(() => {
    if (!setSendBack) return undefined;
    const handler =
      stage === 'lightning' || stage === 'openCryptoPay'
        ? () => (lightningBackRef.current ?? leaveLightningRef.current)()
        : (formFirst || kept) && stage === 'camera'
          ? leaveScan
          : (stage === 'amount' || stage === 'preparing') && !formFirst
            ? () => goToScanRef.current()
            : stage === 'review' ||
                stage === 'submitting' ||
                stage === 'review-error' ||
                (stage === 'send-failed' && !mayBeSent)
              ? () =>
                  stage === 'submitting' && signingBackRef.current
                    ? signingBackRef.current()
                    : backToAmountRef.current()
              : undefined;
    setSendBack(handler);
    return () => setSendBack(undefined);
  }, [stage, setSendBack, formFirst, kept]);

  useEffect(() => {
    if (!reportSendStep || (stage !== 'review' && stage !== 'review-error' && stage !== 'send-failed')) return;
    document.getElementById('passkey-wallet-page-title')?.focus();
  }, [stage, reportSendStep]);

  useLayoutEffect(() => {
    if (stage !== 'amount' && stage !== 'preparing') return;
    const input = amountInputRef.current;
    if (!input) return;
    const fit = (): void => {
      input.style.removeProperty('padding-left');
      const style = getComputedStyle(input);
      const room =
        input.clientWidth -
        paddingPx(style.paddingLeft) -
        paddingPx(style.paddingRight) -
        paddingPx(style.borderLeftWidth) -
        paddingPx(style.borderRightWidth);
      if (!(room > 0)) {
        input.style.removeProperty('font-size');
        return;
      }
      // 48px, then 2px steps, until the text fits. 16px is the floor.
      let size = 48;
      input.style.fontSize = `${size}px`;
      while (size > 16 && input.scrollWidth > input.clientWidth) {
        size -= 2;
        input.style.fontSize = `${size}px`;
      }
      // Beside the unit button the input keeps the button's room on the left as well, so the digits stay centred.
      // Text that does not fit even at 16px gives that room up: the digits then reach from the left edge to the
      // button and never run under it.
      if (input.scrollWidth > input.clientWidth) input.style.paddingLeft = `${AMOUNT_EDGE_PX}px`;
    };
    fit();
    // The fit writes only font-size. A height-only notice must not refit, or the next notice would loop.
    let observer: ResizeObserver | undefined;
    if (typeof ResizeObserver === 'function') {
      let width = input.clientWidth;
      observer = new ResizeObserver(() => {
        const next = input.clientWidth;
        if (next === width) return;
        width = next;
        fit();
      });
      observer.observe(input);
    }
    return () => observer?.disconnect();
  }, [amount, sendMax, stage, unit]);

  // The fee of a payment the page shows again (its outcome arrived after a remount): a custom rate opens its option.
  function restoreFeeRate(rate: SendFeeRate): void {
    setFeeRate(rate);
    setCustomOpen(isCustomFeeRate(rate));
    if (isCustomFeeRate(rate)) setCustomEntry(feeRateText(rate.custom, separator));
  }

  // A prepare ended, with a payment that pays `paid` or with a refusal. wallet-api takes its own estimate when the request
  // arrives, which can be long after the option was chosen (a device connects first): it is the one the payment pays
  // where that was in since the prepare started, else the newest.
  function settleEstimate(rate: SendFeeRate, paid?: number): void {
    const estimates = (feeReads.current.during ?? []).map((read) => estimateOf(rate, read));
    feeReads.current.during = undefined;
    setSettledEstimate(estimates.includes(paid) ? paid : estimates[estimates.length - 1]);
  }

  // Switch walletUltraFee: wallet-api's fees again before every prepare, so the options, the warning for a high custom
  // fee (highFeeReasons) and above all the Ultra rate are those of now, not of the moment the panel opened; the
  // next-block rate follows the mempool from block to block. The Ultra choice takes the fresh rate; when wallet-api no
  // longer sends one, the payment is prepared at Fast. A live read that was asked later and answered first counts instead
  // (readFees). A failed reload keeps the fees and the rate already shown. A payment a device signs reads them again
  // without that switch as well: wallet-api has no event for them.
  async function freshFeeRate(choice: SendFeeRate): Promise<SendFeeRate> {
    const fresh = await readFees().catch(() => undefined);
    if (fresh === undefined) return choice;
    if (!isUltraFeeRate(choice)) return choice;
    const rate = ultraFeeRate(fresh);
    const next: SendFeeRate = rate === undefined ? 'fast' : { ultra: rate };
    setFeeRate(next);
    return next;
  }

  // `previous` is the rate of the shown review when a change of the fee prepares again (changeFee). `fallbackFrom` is the
  // preselected option this prepare falls back from (lowerFeeChoice). `ended` is the confirmed review of the payment that
  // could no longer be sent (prepareEnded): the same payment is prepared again and its new review is confirmed anew.
  async function prepareSend(
    choice: SendFeeRate,
    requested: string,
    keepReview = false,
    previous?: SendFeeRate,
    fallbackFrom?: FeeChoice,
    ended?: { review: SendReview; note?: string },
  ): Promise<void> {
    const generation = ++sendGenerationRef.current;
    feeReads.current.during = undefined;
    let shown: SendReview | undefined;
    confirmedRef.current = false;
    // A view that follows the live version on the form only leaves a prepared payment alone: no read of the fees that is
    // still on its way, the one of opening the panel either, may change the options under its review.
    if (live !== undefined && !estimatesInReview) dropFeeReads();
    setSendError(undefined);
    setSubmitFailure(undefined);
    setFeeFallback(undefined);
    setEndedPayment(ended);
    setEndedAgain(false);
    if (ended !== undefined) setStage('review');
    // A custom rate that is no multiple of 0.1 from 0.1 to CUSTOM_FEE_RATE_MAX (customFeeRate) is refused here, in
    // wallet-api's words; no prepare request is sent. Nothing else can be confirmed until another rate is applied.
    if (isCustomFeeRate(choice) && !isAllowedCustomFeeRate(choice.custom)) {
      setRefreshingReview(false);
      setReview(undefined);
      setSendError(PASSKEY_ERROR_FEE_RATE);
      setPrepareFinal(true);
      setStage('review-error');
      return;
    }
    setRefreshingReview(keepReview);
    if (!keepReview) setStage('preparing');
    feeReads.current.during = feeReads.current.fees ? [feeReads.current.fees] : [];
    let rate = choice;
    try {
      if (ultraFeeOn || signing) rate = await freshFeeRate(choice);
      if (generation !== sendGenerationRef.current) return;
      const input: SendInput = { destination: destination.trim(), amount: requested, feeRate: rate, ...unitInput };
      const sent = await send(input, (prepared) => {
        if (generation !== sendGenerationRef.current) return Promise.resolve(false);
        shown = prepared;
        setReview(prepared);
        settleEstimate(rate, Number(prepared.feeRate));
        setRefreshingReview(false);
        setReviewStale(false);
        setCustomError(undefined);
        setPrepareRemedy(undefined);
        if (fallbackFrom !== undefined && typeof rate === 'string') setFeeFallback({ from: fallbackFrom, to: rate });
        setStage('review');
        return new Promise<boolean>((resolve) => {
          decideRef.current = resolve;
        });
      });
      if (generation !== sendGenerationRef.current) return;
      setResult(sent);
      setStage('done');
    } catch (caught) {
      if (generation !== sendGenerationRef.current) return;
      setRefreshingReview(false);
      if (
        !confirmedRef.current &&
        keepReview &&
        review !== undefined &&
        previous !== undefined &&
        isCustomFeeRate(choice) &&
        isFeeRateRefusal(caught)
      ) {
        // A refused custom rate ends at the field: the review keeps the payment of the last valid rate, which cannot
        // be confirmed any more (its review was declined for the new rate) until a rate is applied again.
        feeReads.current.during = undefined;
        setFeeRate(previous);
        setReviewStale(true);
        setCustomError({ text: paymentErrorText(caught) });
        setStage('review');
        return;
      }
      // The preselected fee cannot pay this amount: the next lower option is prepared instead, and the review says so.
      // Only while the person has not chosen a fee, and only before anything was confirmed.
      const preset = typeof choice === 'string' ? choice : undefined;
      const lower =
        !confirmedRef.current && !keepReview && !feeChosenRef.current && preset !== undefined
          ? lowerFeeChoice(preset, presets, feeReads.current.fees?.rates)
          : undefined;
      if (lower !== undefined && preset !== undefined && isLowerFeeRefusal(caught)) {
        setFeeRate(lower);
        void prepareSend(lower, requested, false, undefined, fallbackFrom ?? preset);
        return;
      }
      // The confirmed payment can no longer be sent and nothing was sent: the same payment is prepared again, and only a
      // new confirmation of the new review sends it. Once: when that payment ends the same way, the failure is shown and
      // Try again is the person's own choice.
      const confirmedEnded = confirmedRef.current && prepareEnded(caught);
      if (confirmedEnded && ended === undefined && shown !== undefined) {
        const again = { review: shown, note: endedNote(caught) };
        void prepareSend(choice, requested, true, undefined, fallbackFrom, again);
        return;
      }
      setSendError(sendFailureText(caught));
      if (confirmedRef.current && !confirmedEnded) {
        if (submitFailureCode(caught)) setSubmitFailure(caught);
        setStage('send-failed');
      } else if (confirmedEnded) {
        setReview(undefined);
        setEndedAgain(true);
        setPrepareFinal(false);
        setPrepareRemedy(undefined);
        setStage('review-error');
      } else {
        setReview(undefined);
        settleEstimate(rate);
        setPrepareFinal(paymentRefusal(caught)?.retryable === false);
        setPrepareRemedy(refusalRemedy(caught));
        setHighestSats(highestAmountOf(caught));
        setStage('review-error');
      }
    }
  }

  // The fee a new prepare starts from (Continue, Try again): the person's own choice, else the preselected one again, so
  // a fallback for an earlier amount never sticks to the next one (lowerFeeChoice falls back anew where needed).
  function startFeeRate(): SendFeeRate {
    if (feeChosenRef.current) return feeRate;
    const preset = defaultFeeChoice(ultraFeeOn);
    setFeeRate(preset);
    return preset;
  }

  function continueToReview(): void {
    if (fiatAmount) setFrozenSats(satsAmount as string);
    void prepareSend(startFeeRate(), satsAmount as string);
  }

  function decide(accepted: boolean): void {
    const resolve = decideRef.current;
    decideRef.current = undefined;
    setConfirming(false);
    ownRunRef.current = accepted;
    if (!accepted) {
      sendGenerationRef.current += 1;
      feeReads.current.during = undefined;
      setRefreshingReview(false);
      setSendError(undefined);
      setSubmitFailure(undefined);
      setCustomError(undefined);
      setReviewStale(false);
      confirmedRef.current = false;
      setStage('amount');
      signing?.onForm();
    } else {
      confirmedRef.current = true;
      setStage('submitting');
    }
    resolve?.(accepted);
  }

  function backToAmount(): void {
    decide(false);
  }

  // The confirmation of a payment a device signs: wallet-api has no event for its fees, so they are read right before
  // the signature as well. An estimate that moved since the person pressed the button is shown first
  // (FEE_ESTIMATE_CHANGED_NOTE): the person confirms the amounts of the review again, which are the ones that are signed,
  // or chooses the new estimate. Fees that cannot be read hold no payment up.
  async function confirmFresh(): Promise<void> {
    const generation = sendGenerationRef.current;
    const before = newEstimate;
    setConfirming(true);
    const fresh = await readFees().catch(() => undefined);
    // Back ended this confirmation while the fees were read (decide).
    if (generation !== sendGenerationRef.current) return;
    setConfirming(false);
    const estimate = estimateOf(feeRate, fresh);
    if (estimate !== before && estimateMoved(estimate)) return;
    decide(true);
  }

  // Try again after a failure that kept the signed payment: submit() of that payment, never a new send().
  async function retrySubmit(retry: ResubmitPayment, failed: SendReview): Promise<void> {
    const generation = ++sendGenerationRef.current;
    const input: SendInput = {
      destination: destination.trim(),
      amount: satsAmount as string,
      feeRate,
      ...unitInput,
    };
    setSendError(undefined);
    setStage('submitting');
    // This panel submits it, so it shows the outcome itself, also where it opened after the first attempt.
    ownRunRef.current = true;
    try {
      const sent = await retry(submitFailure, input, failed);
      if (generation !== sendGenerationRef.current) return;
      setSubmitFailure(undefined);
      setResult(sent);
      setStage('done');
    } catch (caught) {
      if (generation !== sendGenerationRef.current) return;
      // wallet-api's final answer that the payment was never sent and no longer can be: it is prepared again.
      if (prepareEnded(caught)) {
        const again = { review: failed, note: endedNote(caught) };
        void prepareSend(feeRate, satsAmount as string, true, undefined, undefined, again);
        return;
      }
      setSendError(paymentErrorText(caught));
      setSubmitFailure(lastSubmitFailure(caught, submitFailure));
      setStage('send-failed');
    }
  }

  // The rate the chosen option shows, one rule for every step: the one its payment pays, read from the payment itself
  // (sendReview), from its review to its outcome. Without a payment, also while one is prepared and a device connects for
  // it, there is none yet and the option shows wallet-api's newest estimate (undefined here). Ultra and Custom ask for a
  // rate of their own, which is the rate at every step.
  const preparedRate = isUltraFeeRate(feeRate)
    ? feeRate.ultra
    : review && !refreshingReview
      ? Number(review.feeRate)
      : undefined;
  const newEstimate = estimateOf(feeRate, fees);
  // wallet-api's estimate of the chosen option moved since the prepare. A payment can pay another rate than its estimate
  // without that, as one that pays for unconfirmed parents too.
  const estimateBefore = isUltraFeeRate(feeRate) ? feeRate.ultra : (settledEstimate ?? preparedRate);
  function estimateMoved(estimate: number | undefined): estimate is number {
    return (
      estimate !== undefined && estimateBefore !== undefined && estimate !== estimateBefore && estimate !== preparedRate
    );
  }
  const estimateChanged = estimateMoved(newEstimate);

  // The amount wallet-api named as the highest one payment can send, in place of the refused one.
  function sendHighest(sats: string): void {
    setSendMax(false);
    setFiatUnit(undefined);
    setKeptSats(undefined);
    setAmount(amountText(sats, unit, separator));
    if (fiatAmount) setFrozenSats(sats);
    void prepareSend(startFeeRate(), sats);
  }

  function changeFee(choice: SendFeeRate): void {
    // The rate of a review that can no longer be confirmed (reviewStale) prepares again, and so does the chosen option
    // once its estimate changed.
    if ((sameFeeRate(choice, feeRate) && !reviewStale && !estimateChanged) || stage === 'send-failed') return;
    feeChosenRef.current = true;
    const resolve = decideRef.current;
    decideRef.current = undefined;
    resolve?.(false);
    setFeeRate(choice);
    void prepareSend(choice, satsAmount as string, true, feeRate);
  }

  // One of wallet-api's rates: closes the Custom option and prepares again when the rate changes.
  function choosePreset(choice: FeeChoice): void {
    if (stage === 'send-failed') return;
    setCustomOpen(false);
    setCustomError(undefined);
    changeFee(choice);
  }

  // Ultra (switch walletUltraFee): wallet-api's next-block rate as an explicit rate; like a preset it closes Custom.
  function chooseUltra(rate: number): void {
    if (stage === 'send-failed') return;
    setCustomOpen(false);
    setCustomError(undefined);
    changeFee({ ultra: rate });
  }

  // The Custom option opens its field and prepares nothing until Apply.
  function chooseCustom(): void {
    if (stage === 'send-failed') return;
    feeChosenRef.current = true;
    setCustomOpen(true);
  }

  // Apply prepares again with the typed rate in sat/vB (steps of 0.1, enteredCustomRate), as a change of the fee does. A
  // text that names no rate, and a rate outside wallet-api's bounds where the device knows them, is refused at the field
  // without a request; the review keeps the payment of the last valid rate. A rate wallet-api still refuses ends at the
  // field (prepareSend). Without bounds of wallet-api the line names the package's (CUSTOM_FEE_RATE_MIN to
  // CUSTOM_FEE_RATE_MAX), written as the app language writes rates.
  function applyCustom(): void {
    if (!hasCustomFeeEntry(customEntry)) return;
    const rate = applicableCustomFeeRate(customEntry, fees?.custom, typed);
    if (rate === undefined) {
      setCustomError({
        text: CUSTOM_FEE_RANGE_ERROR,
        values: {
          min: feeRateText(fees?.custom?.min ?? CUSTOM_FEE_RATE_MIN, separator),
          max: feeRateText(fees?.custom?.max ?? CUSTOM_FEE_RATE_MAX, separator),
        },
      });
      return;
    }
    setCustomError(undefined);
    changeFee({ custom: rate });
  }

  // Why the recipient field does not take a value: the reason of parseRecipient (a BIP21 URI or an address of the
  // wallet's network is taken).
  function recipientReason(value: string): string | undefined {
    const parsed = parseRecipient(value, network);
    return parsed.ok ? undefined : parsed.error;
  }

  // The recipient field has stopped its camera and its paste before it hands the value on; leaving the camera stage
  // unmounts it, which stops whatever it still runs. Only the bare address is kept; a BIP21 URI's amount fills the
  // amount field in the chosen unit of Bitcoin (BTC or sats; a fiat entry goes back to it, since the URI names BTC).
  // The field hands on only what recipientReason took.
  function acceptRecipient(value: string): void {
    const recipient = recipientOf(value, network);
    setDestination(recipient.address);
    setOnChainFallback(undefined);
    setAmountFromCode(false);
    if (recipient.amount !== undefined) {
      setSendMax(false);
      setFiatUnit(undefined);
      setKeptSats(undefined);
      setAmount(amountText(recipient.amount, unit, separator));
    }
  }

  // With wallet-api's destination check: the Bitcoin destination the device read from the code, the amount it read
  // when the code named one, and, for the address of a code whose Lightning part is not paid, why it is the on-chain
  // fallback (wallet-api's `fallback`).
  function acceptDestination(value: string, amountSats?: number, fallback?: SendFallbackReason): void {
    setDestination(value);
    setOnChainFallback(fallback);
    if (amountSats !== undefined) {
      setSendMax(false);
      setFiatUnit(undefined);
      setKeptSats(undefined);
      // wallet-api names whole sats; the field shows them in the unit it is in (switch walletBtcAmount).
      setAmount(amountText(String(amountSats), unit, separator));
    }
    setAmountFromCode(amountSats !== undefined);
    setStage('amount');
  }

  // A value the recipient field handed on: with wallet-api's destination check its answer decides the path, without it
  // the value is the Bitcoin recipient.
  function selectDestination(value: string): void {
    if (checkDestination) {
      void resolveDestination(checkDestination, value);
      return;
    }
    if (kept) {
      refuseDestination(BITCOIN_PAYMENT_KEPT);
      return;
    }
    acceptRecipient(value);
    setStage('amount');
  }

  function refuseDestination(reason: string): void {
    setDestinationError(reason);
    setCaptureKey((key) => key + 1);
  }

  // The visitor changed the amount or its unit: the text of a unit switch no longer names its sats, and the amount of a
  // code still being checked no longer replaces this one.
  function editAmount(text?: string): void {
    amountEditRef.current += 1;
    setAmountFromCode(false);
    if (text === undefined) return;
    setSendMax(false);
    setKeptSats(undefined);
    setAmount(text);
  }

  // Asks wallet-api what the text is; its answer decides the path. Only the newest text counts. A refused text brings
  // the recipient field back (a new mount, which starts the camera again) with the reason as a notice.
  async function resolveDestination(
    check: (input: string) => Promise<WalletDestination>,
    value: string,
  ): Promise<void> {
    const generation = ++destinationGenRef.current;
    const edit = amountEditRef.current;
    setDestinationError(undefined);
    setChecking(true);
    let answer: WalletDestination;
    try {
      answer = await check(value);
    } catch (caught) {
      if (generation !== destinationGenRef.current) return;
      // wallet-api's sentence for the user, as for a refused payment; the app reads no code.
      setChecking(false);
      refuseDestination(paymentErrorText(caught));
      return;
    }
    if (generation !== destinationGenRef.current) return;
    setChecking(false);
    // The device reads the scanned text itself and takes only what it read (passkey-scanned-destination.ts): an answer
    // that names another address, invoice or amount than the code is refused, and the on-chain address and amount of
    // a BIP-21 code are the device's own.
    let bound: ReturnType<typeof bindScannedDestination>;
    try {
      bound = bindScannedDestination(value, answer, network);
    } catch {
      refuseDestination(DESTINATION_NOT_SCANNED);
      return;
    }
    if (bound.paid.kind === 'bitcoinAddress') {
      if (kept) {
        refuseDestination(BITCOIN_PAYMENT_KEPT);
      } else {
        acceptDestination(
          bound.paid.address,
          edit === amountEditRef.current ? bound.uriAmountSats : undefined,
          sendFallbackOf(answer),
        );
      }
    } else if (answer.openCryptoPay === true && openCryptoPay && !kept) {
      // Its view also offers to pay with Bitcoin: with a kept Bitcoin payment the link is paid over Lightning or not.
      setPayLink({ input: value, receiver: scannedReceiver(bound.paid), destination: answer });
      setStage('openCryptoPay');
    } else if (answer.family === 'spark' && lightning) {
      setHandover(answer);
      setStage('lightning');
    } else {
      refuseDestination(kept && answer.openCryptoPay === true ? BITCOIN_PAYMENT_KEPT : DESTINATION_UNSUPPORTED);
    }
  }

  // From the camera to the form (or the kept payment) without a scanned code: a check that is still on its way no longer
  // changes the page.
  function leaveScan(): void {
    destinationGenRef.current += 1;
    setChecking(false);
    setDestinationError(undefined);
    setStage(kept ? 'send-failed' : 'amount');
  }

  // From the kept payment to the camera, for a Lightning destination only.
  function scanLightning(): void {
    setHandover(undefined);
    setDestinationError(undefined);
    setStage('camera');
  }

  // From the hint of the camera page: the Lightning view without a destination. A check that is still on its way
  // no longer changes the page.
  function showLightning(): void {
    destinationGenRef.current += 1;
    setChecking(false);
    setDestinationError(undefined);
    setHandover(undefined);
    setStage('lightning');
  }

  // The page was opened for the unfinished Lightning payments, but the Lightning view was not there yet when it
  // mounted (the wallet's configuration arrived later): it opens once, from the page Send opened on.
  const lightningOn = lightning !== undefined;
  const resumedRef = useRef(false);
  useEffect(() => {
    if (!lightningResume || !lightningOn || resumedRef.current) return;
    resumedRef.current = true;
    if (stage === 'camera' || mayBeSent || (formFirst && stage === 'amount')) showLightning();
  }, [lightningResume, lightningOn]);

  useEffect(() => {
    return () => {
      destinationGenRef.current += 1;
    };
  }, []);

  // The camera stage mounts the recipient field, which starts the camera.
  function goToScan(): void {
    setHandover(undefined);
    setPayLink(undefined);
    sendGenerationRef.current += 1;
    feeReads.current.during = undefined;
    const resolve = decideRef.current;
    decideRef.current = undefined;
    ownRunRef.current = false;
    resolve?.(false);
    setSendError(undefined);
    setReview(undefined);
    setStage('camera');
  }

  // The way back of the Lightning view: to the kept Bitcoin payment, else to the camera, or to the form the page opened
  // on.
  function leaveLightning(): void {
    if (kept) {
      setHandover(undefined);
      setStage('send-failed');
      return;
    }
    goToScan();
    if (formFirst) setStage('amount');
  }

  goToScanRef.current = goToScan;
  leaveLightningRef.current = leaveLightning;
  backToAmountRef.current = backToAmount;
  signingBackRef.current = signing?.onBack;

  const primary = glass
    ? 'wtk-primary'
    : 'min-h-[52px] w-full rounded-[12px] border border-[transparent] bg-dfxBlue-800 px-4 py-2 text-base font-semibold leading-[1.5] text-white disabled:border-dfxGray-400 disabled:bg-dfxGray-400 disabled:text-dfxGray-800';
  const quiet = SEND_QUIET;
  const flow = 'mx-auto flex w-full max-w-[520px] flex-col';
  const actions =
    'mt-auto grid gap-2 bg-[linear-gradient(180deg,rgba(255,255,255,0),#ffffff_24%)] pt-4 pb-6 group-data-[send-desk]:mt-0 group-data-[send-desk]:bg-none';

  // The network can refuse a payment after its submit: the page then shows its open outcome, and no new payment is
  // offered (sentNotFinal).
  // A kept payment whose outcome is not known is followed too, from the moment it is kept, by the transaction it was
  // prepared as (keptPaymentTxid): wallet-api's row of it says that the payment was sent, and the page shows it as sent
  // without Try again. The hook repeats a failed read of that row and reads it on every live event. The page of a device
  // account reads that account itself and hands its row in (submittedRow): the hook then reads nothing. A view that
  // follows its payment itself says what became of it (`sentStatus`, `settled`): the account of the open wallet, which
  // the hook reads, does not list it.
  const followsItself = sentStatus !== undefined;
  const keptTxid = stage === 'send-failed' && !followsItself ? keptPaymentTxid(submitFailure) : undefined;
  const followedTxid = stage === 'done' && !followsItself ? result?.txid : keptTxid;
  const ownRow = useSubmittedPayment(submittedRow ? undefined : followedTxid);
  const followed = submittedRow && followedTxid !== undefined ? submittedRow(followedTxid) : ownRow;
  const arrivedTxid = keptTxid === undefined ? undefined : followed?.txid;

  useEffect(() => {
    if (arrivedTxid === undefined) return;
    // An answer of Try again that is still on its way is not needed any more.
    sendGenerationRef.current += 1;
    setSendError(undefined);
    setSubmitFailure(undefined);
    setResult({ txid: arrivedTxid, alreadySubmitted: true });
    setStage('done');
  }, [arrivedTxid]);

  const done = readySendDone(stage, result, review);
  // A cancellation that waits or is done decides, also while wallet-api still names the payment `broadcast`, and over
  // a refusal by the network (outcomeOpen): the payment does not reach its recipient.
  const cancel = followed?.cancellation?.state;
  const cancelling = cancel === 'pending' || cancel === 'cancelled';
  const notFinal = followsItself ? sentStatus === PAYMENT_NOT_FINAL_STATUS : !cancelling && sentNotFinal(followed);
  // Once a block holds the payment, or a version that took its place, or the payment is being or was cancelled, the
  // page names that state as the history does.
  const settledRow =
    followed && (cancelling || ['confirmed', 'replaced'].includes(followed.status)) ? followed : undefined;
  const waiting = settledRow ? outgoingTitle(settledRow) : 'Waiting for confirmation';
  const state = t(sentStatus ?? (notFinal ? PAYMENT_NOT_FINAL_STATUS : waiting));
  // The heading and the check mark follow the same state as the status: a payment that is being or was cancelled is
  // named by its cancellation, without the check mark, never as «Payment sent». A payment whose faster version is in
  // a block (`replaced` without a cancellation that is done) reached its recipient and keeps heading and check.
  const plainTitle = notFinal ? t(PAYMENT_NOT_FINAL) : cancelling ? state : undefined;
  // The document title names what the heading names: the page has no bar on this step, so it tells the frame.
  const shownDone = done !== undefined;
  useLayoutEffect(() => {
    if (!shownDone) return;
    const step = sendStepHeading('done');
    reportSendStep?.(step.heading, { inset: step.inset, title: plainTitle });
  }, [shownDone, plainTitle, reportSendStep]);

  if (done) {
    const result = done.result;
    const review = done.review;
    const doneFiat = fiatOf(review);
    const openHint = t(followsItself ? PAYMENT_OPEN_HINT : PAYMENT_NOT_FINAL_HINT);
    const headingId = sendPageStep?.barHidden ? 'passkey-wallet-page-title' : undefined;
    if (glass) {
      const copyOf = (value: string, label: string, done: string) => ({
        label: t(label),
        copied: copied?.ok === true && copied.text === done,
        onCopy: () => void copy(value, done),
      });
      return (
        <SendDoneScreen
          headingRef={doneHeadingRef}
          headingId={headingId}
          openTitle={plainTitle}
          amount={shownAmount(review.amount)}
          counter={
            doneFiat
              ? fiatLine(doneFiat.amount, doneFiat.testValue, '', 'passkey-send-done-fiat', doneFiat.stale)
              : null
          }
          notice={
            notFinal ? (
              <p role="alert">{openHint}</p>
            ) : result.alreadySubmitted ? (
              <p>{t('This payment was already submitted.')}</p>
            ) : null
          }
          facts={[
            {
              label: t('To'),
              value: review.destination,
              copy: {
                ...copyOf(review.destination, 'Copy address', ADDRESS_COPIED),
                shown: addressGroups(review.destination).join(' '),
              },
              testId: 'passkey-send-done-to',
            },
            {
              label: t('Network fee'),
              value: shownAmount(review.fee),
              sub: doneFiat && feeFiat(doneFiat),
            },
            ...(sentStatus === null ? [] : [{ label: t('Status'), value: state }]),
            {
              label: t('Transaction ID'),
              value: result.txid,
              copy: copyOf(result.txid, 'Copy transaction ID', TXID_COPIED),
              testId: 'passkey-send-txid',
            },
          ]}
          status={<CopyStatus feedback={copied} text={(key) => t(key)} testId="passkey-send-copy-status" />}
          onDone={onDone}
        />
      );
    }
    return (
      <SendDoneFrame
        scrollRef={scrollRef}
        headingRef={doneHeadingRef}
        headingId={headingId}
        title={plainTitle ?? t('Payment sent')}
        notFinal={plainTitle !== undefined}
        amount={shownAmount(review.amount)}
        extra={
          doneFiat
            ? fiatLine(doneFiat.amount, doneFiat.testValue, 'pt-1', 'passkey-send-done-fiat', doneFiat.stale)
            : null
        }
        notice={
          notFinal ? (
            <p role="alert" className="text-sm leading-[1.43] text-dfxBlue-800">
              {openHint}
            </p>
          ) : result.alreadySubmitted ? (
            <p className="text-sm leading-[1.43] text-dfxBlue-800">{t('This payment was already submitted.')}</p>
          ) : null
        }
        lines={[
          {
            label: t('To'),
            value: <SendDoneAddress address={review.destination} />,
          },
          ...(sentStatus === null ? [] : [{ label: t('Status'), value: <span>{state}</span> }]),
          {
            label: t('Transaction'),
            value: (
              <SendTxid
                txid={result.txid}
                copied={copied?.ok === true}
                onCopy={() => void copy(result.txid, TXID_COPIED)}
              />
            ),
          },
        ]}
        after={<CopyStatus feedback={copied} text={(key) => t(key)} testId="passkey-send-copy-status" />}
        doneLabel={t('Done')}
        onDone={onDone}
      />
    );
  }

  if (stage === 'review' || stage === 'submitting' || stage === 'review-error' || stage === 'send-failed') {
    const busyReview = stage === 'submitting' || refreshingReview || confirming;
    // A refused custom rate keeps the fee choice on the screen, so another rate (or one of wallet-api's) can be
    // applied without going back: Back and Continue would prepare the refused rate again. Not for a payment that was
    // sent already ('sent'): another rate would pay a second time.
    const alreadySent = stage === 'review-error' && prepareRemedy === 'sent';
    const customRetry =
      customFeeOn && stage === 'review-error' && !alreadySent && customOpen && isCustomFeeRate(feeRate);
    // A refusal another fee or amount can resolve keeps the fee choice too, and every refusal the amount can resolve
    // keeps Change amount at the amount: the screen is never a dead end (DFXswiss/app#2110).
    const feeRetry = stage === 'review-error' && (prepareRemedy === 'fee' || prepareRemedy === 'rate');
    const amountRetry = stage === 'review-error' && (prepareRemedy === 'fee' || prepareRemedy === 'amount');
    // The open Custom option shows a rate the prepared payment does not have yet (none applied, or the field holds
    // another number than the applied one): the review still shows the payment of the earlier rate, so it cannot be
    // confirmed until Apply prepares it with the rate in the field. After wallet-api refused a rate (reviewStale) the
    // shown payment's review is declined, so even its own rate in the field needs Apply again.
    const customPending =
      customFeeOn &&
      stage === 'review' &&
      customOpen &&
      (reviewStale ||
        !(
          isCustomFeeRate(feeRate) &&
          hasCustomFeeEntry(customEntry) &&
          feeRate.custom === enteredCustomRate(customEntry)
        ));
    // Switch walletUltraFee: the fee options (`presets`). Ultra shows only with wallet-api's rate (or for a payment
    // restored at it).
    const ultraRate = ultraFeeOn ? (isUltraFeeRate(feeRate) ? feeRate.ultra : ultraFeeRate(fees)) : undefined;
    const optionCount = presets.length + (ultraRate !== undefined ? 1 : 0) + (customFeeOn ? 1 : 0);
    // A high fee of a payment prepared at a custom rate needs an explicit confirmation (highFeeReasons).
    const highFee =
      ultraFeeOn && stage === 'review' && review && isCustomFeeRate(feeRate) && !customPending
        ? highFeeReasons(review, feeRate.custom, fees)
        : [];
    const highFeeOpen = highFee.length > 0 && confirmedHighFee !== review;
    const checkMessage = sendError !== undefined && sendError !== PASSKEY_ERROR_FALLBACK ? t(sendError) : undefined;
    // Try again submits the kept signed payment again, where wallet-api says the same request can succeed (or the
    // outcome is not known); a final refusal offers none.
    const retryable = submitFailure !== undefined && paymentFailure(submitFailure).retry;
    const shownFiat = review ? fiatOf(review) : undefined;
    const rows: [string, JSX.Element][] = review
      ? [
          [t('To'), <GroupedAddress key="to" address={review.destination} />],
          [
            t('Network fee'),
            shownFiat ? (
              <span key="fee" className="grid justify-items-end">
                <span>{`${review.fee} ${t('sats')}`}</span>
                <span
                  className="text-sm font-normal leading-[1.43] text-dfxGray-800"
                  data-testid="passkey-review-fee-fiat"
                >
                  {formatFiatValue(shownFiat.fee, (fiat as SendFiat).currency, locale)}
                </span>
                {shownFiat.stale ? (
                  <span
                    className="text-sm font-normal leading-[1.43] text-dfxGray-800"
                    data-testid="passkey-review-fee-fiat-stale"
                  >
                    {t(PRICES_NOT_CURRENT)}
                  </span>
                ) : null}
              </span>
            ) : (
              <span key="fee">{`${review.fee} ${t('sats')}`}</span>
            ),
          ],
        ]
      : [];
    // Glass design: the cards stand on top, also those of a payment that could not be prepared.
    const cards = review ? (
      <SendReviewCards
        amount={shownAmount(review.amount)}
        counter={
          shownFiat ? fiatLine(shownFiat.amount, shownFiat.testValue, '', 'passkey-review-fiat', shownFiat.stale) : null
        }
        address={review.destination}
      />
    ) : (
      <SendReviewCards
        amount={satsAmount !== undefined && satsAmount !== 'max' ? shownAmount(satsAmount) : undefined}
        address={destination.trim()}
      />
    );
    const changeAmount = (
      <>
        {highestSats !== undefined ? (
          <button
            type="button"
            className={primary}
            disabled={refreshingReview}
            data-testid="passkey-send-highest"
            onClick={() => sendHighest(highestSats)}
          >
            {t(SEND_HIGHEST, { amount: shownAmount(highestSats) })}
          </button>
        ) : null}
        {/* The amount step with the amount kept, as Back does; named for what it is for on this screen. */}
        <button
          type="button"
          className={quiet}
          disabled={refreshingReview}
          data-testid="passkey-send-change-amount"
          onClick={backToAmount}
        >
          {t(CHANGE_AMOUNT)}
        </button>
      </>
    );
    return (
      <ReviewFrame
        glass={glass}
        cards={cards}
        scrollRef={scrollRef}
        heading={
          sendPageStep ? null : (
            <h2
              ref={reviewHeadingRef}
              tabIndex={-1}
              className="text-[20px] font-bold leading-[1.3] text-dfxBlue-800 focus:outline-none"
            >
              {t('Check the payment')}
            </h2>
          )
        }
        actions={
          stage === 'review-error' ? (
            prepareFinal || alreadySent ? null : (
              <button
                type="button"
                className={primary}
                onClick={() => void prepareSend(startFeeRate(), satsAmount as string)}
              >
                {t('Try again')}
              </button>
            )
          ) : stage === 'send-failed' ? (
            <>
              {retryable && resubmit ? (
                <button
                  type="button"
                  className={primary}
                  onClick={() => void retrySubmit(resubmit, review as SendReview)}
                >
                  {t('Try again')}
                </button>
              ) : null}
              {/* The kept payment holds Bitcoin back, never Lightning: another balance. */}
              {mayBeSent && lightning && checkDestination ? (
                <button
                  type="button"
                  className={quiet}
                  data-testid="passkey-send-lightning-scan"
                  onClick={scanLightning}
                >
                  {t(PAY_WITH_LIGHTNING)}
                </button>
              ) : null}
            </>
          ) : (
            <>
              <button
                type="button"
                className={primary}
                disabled={busyReview || customPending || reviewStale || highFeeOpen}
                aria-describedby={
                  customError !== undefined && customOpen
                    ? customErrorId
                    : customPending
                      ? applyHintId
                      : highFeeOpen
                        ? highFeeId
                        : undefined
                }
                onClick={() => (signing ? void confirmFresh() : decide(true))}
              >
                {t(stage === 'submitting' ? 'Sending…' : 'Confirm and send')}
              </button>
            </>
          )
        }
        back={
          <button
            type="button"
            className={quiet}
            disabled={busyReview && !confirming && !(stage === 'submitting' && signing)}
            onClick={() => {
              if (stage === 'submitting' && signing) signing.onBack();
              else if (mayBeSent) onLeave?.();
              else backToAmount();
            }}
          >
            {t('Back')}
          </button>
        }
      >
        {stage === 'submitting' ? signing?.note : null}
        {stage === 'review-error' && endedAgain ? (
          <DangerNotice testId="passkey-send-review-error" title={t(sendError as string)} />
        ) : stage === 'review-error' ? (
          <DangerNotice
            testId="passkey-send-review-error"
            title={t(PREPARE_FAILED)}
            // No «Nothing was sent» beside the sentence that exactly this payment was sent already ('sent').
            hint={
              alreadySent
                ? undefined
                : feeRetry
                  ? t(amountRetry ? PREPARE_FAILED_CHOICE_HINT : PREPARE_FAILED_RATE_HINT)
                  : prepareFinal
                    ? undefined
                    : t(PREPARE_FAILED_HINT)
            }
            extra={checkMessage}
          />
        ) : null}
        {onChainFallback !== undefined ? (
          // The confirmation of the fallback: what is confirmed here is an on-chain payment with the fee below.
          <p
            role="note"
            className="rounded-[12px] border border-dfxRedBlue-400 bg-white p-3 text-sm leading-[1.43] text-dfxBlue-800"
            data-testid="passkey-send-review-fallback"
          >
            <b className="font-semibold">{t(SEND_FALLBACK_TITLE)}</b> {t(SEND_FALLBACK_REASONS[onChainFallback])}
          </p>
        ) : null}
        {review ? reviewStatus : null}
        {stage === 'review' && feeFallback ? (
          <p role="status" data-testid="passkey-send-fee-fallback" className="text-sm leading-[1.43] text-dfxBlue-800">
            {t(FEE_FALLBACK_NOTE, { from: t(FEE_LABELS[feeFallback.from]), to: t(FEE_LABELS[feeFallback.to]) })}
          </p>
        ) : null}
        {stage === 'review' && endedPayment && review ? (
          <p
            role="status"
            data-testid="passkey-send-prepared-again"
            className="text-sm leading-[1.43] text-dfxBlue-800"
          >
            {[
              t(PREPARED_AGAIN),
              ...(endedPayment.note ? [t(endedPayment.note)] : []),
              ...(String(review.amount) !== String(endedPayment.review.amount)
                ? [
                    t(AMOUNT_CHANGED_NOTE, {
                      from: shownAmount(endedPayment.review.amount),
                      to: shownAmount(review.amount),
                    }),
                  ]
                : []),
              ...(String(review.fee) !== String(endedPayment.review.fee)
                ? [t(FEE_CHANGED_NOTE, { from: shownAmount(endedPayment.review.fee), to: shownAmount(review.fee) })]
                : []),
            ].join(' ')}
          </p>
        ) : null}
        {stage === 'send-failed' ? (
          <DangerNotice
            testId="passkey-send-confirmed-error"
            title={t(sendError as string)}
            // The hint explains Try again where the outcome is unknown; wallet-api's own sentence says what to do.
            // Without that sentence the title is "The payment was refused." and the line below names the reason by
            // the text of wallet-api's code (M-14), when the code has one.
            hint={submitFailureCode(submitFailure) === 'submit-unknown' ? t(PAYMENT_RESUBMIT_HINT) : undefined}
            extra={sendError === PAYMENT_REFUSED ? translatedRefusal(submitFailure) : undefined}
          />
        ) : null}
        {mayBeSent && lightning && lightningOpen ? lightningOpen(showLightning) : null}
        {review || customRetry || feeRetry ? (
          <>
            {review && !glass ? (
              // With the line that asks for Apply the amount takes less room, so the review still fits 1280×720.
              <SendAmount
                tight={customPending}
                value={shownAmount(review.amount)}
                extra={
                  shownFiat
                    ? fiatLine(shownFiat.amount, shownFiat.testValue, 'pt-1', 'passkey-review-fiat', shownFiat.stale)
                    : null
                }
              />
            ) : null}
            <fieldset disabled={busyReview} className="m-0 min-w-0 border-0 p-0">
              <legend className="mb-2 text-sm font-semibold leading-[1.43] text-dfxBlue-800">{t('Network fee')}</legend>
              <div
                className={`passkey-review-speeds grid ${FEE_GRID[optionCount]} gap-0 rounded-[16px] bg-dfxGray-300 p-1`}
              >
                {ultraRate !== undefined ? (
                  <button
                    type="button"
                    aria-pressed={!customOpen && isUltraFeeRate(feeRate)}
                    aria-disabled={stage === 'send-failed' || undefined}
                    tabIndex={stage === 'send-failed' ? -1 : undefined}
                    onClick={() => chooseUltra(ultraFeeRate(fees) ?? ultraRate)}
                    className={`${FEE_OPTION} ${stage === 'send-failed' ? 'pointer-events-none ' : ''}${
                      !customOpen && isUltraFeeRate(feeRate) ? 'bg-dfxBlue-800 text-white' : 'text-dfxBlue-400'
                    }`}
                  >
                    <span className="block font-semibold">{t('Ultra')}</span>
                    <small className="block text-sm font-normal leading-[1.43]">
                      {t('{{rate}} sat/vB', { rate: feeRateText(ultraRate, separator) })}
                    </small>
                  </button>
                ) : null}
                {presets.map((choice) => {
                  const chosen = !customOpen && feeRate === choice;
                  // The option of the prepared payment keeps the rate of that payment; the others show the estimates.
                  const rate = (feeRate === choice ? preparedRate : undefined) ?? fees?.rates[choice];
                  return (
                    <button
                      key={choice}
                      type="button"
                      aria-pressed={chosen}
                      aria-disabled={stage === 'send-failed' || undefined}
                      tabIndex={stage === 'send-failed' ? -1 : undefined}
                      onClick={() => choosePreset(choice)}
                      className={`${FEE_OPTION} ${stage === 'send-failed' ? 'pointer-events-none ' : ''}${
                        chosen ? 'bg-dfxBlue-800 text-white' : 'text-dfxBlue-400'
                      }`}
                    >
                      <span className="block font-semibold">{t(FEE_LABELS[choice])}</span>
                      {fees && rate !== undefined ? (
                        <small className="block text-sm font-normal leading-[1.43]">
                          {t('{{rate}} sat/vB', { rate: feeRateText(rate, separator) })}
                        </small>
                      ) : null}
                    </button>
                  );
                })}
                {customFeeOn ? (
                  <button
                    type="button"
                    aria-pressed={customOpen}
                    aria-disabled={stage === 'send-failed' || undefined}
                    tabIndex={stage === 'send-failed' ? -1 : undefined}
                    onClick={chooseCustom}
                    className={`${FEE_OPTION} ${stage === 'send-failed' ? 'pointer-events-none ' : ''}${
                      customOpen ? 'bg-dfxBlue-800 text-white' : 'text-dfxBlue-400'
                    }`}
                  >
                    <span className="block font-semibold">{t('Custom')}</span>
                    {/* The rate of the prepared payment; a refused rate has none and stays only in the field. */}
                    {isCustomFeeRate(feeRate) && review ? (
                      <small className="block text-sm font-normal leading-[1.43]">
                        {t('{{rate}} sat/vB', { rate: feeRateText(feeRate.custom, separator) })}
                      </small>
                    ) : null}
                  </button>
                ) : null}
              </div>
              {customFeeOn && customOpen && stage !== 'send-failed' ? (
                // Label and wallet-api's bounds share the first row, field and Apply the second, so the review still
                // fits a 1280×720 desktop with the field open. No <form>: a wallet file renders no element that loads
                // from a URL (passkey-wallet-api-only.test.ts), so Enter in the field applies the rate itself.
                <div className="passkey-custom-fee mt-2 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1">
                  <label htmlFor={customFieldId} className="text-sm font-semibold leading-[1.43] text-dfxBlue-800">
                    {t('Fee rate (sat/vB)')}
                  </label>
                  {fees?.custom ? (
                    <p id={customHintId} className="text-right text-sm leading-[1.43] text-dfxGray-800">
                      {t('{{min}} to {{max}} sat/vB', {
                        min: feeRateText(fees.custom.min, separator),
                        max: feeRateText(fees.custom.max, separator),
                      })}
                    </p>
                  ) : (
                    <span aria-hidden="true" />
                  )}
                  <input
                    id={customFieldId}
                    type="text"
                    inputMode="decimal"
                    autoComplete="off"
                    value={customEntry}
                    aria-invalid={customError !== undefined || undefined}
                    aria-describedby={
                      [fees?.custom ? customHintId : undefined, customError !== undefined ? customErrorId : undefined]
                        .filter(Boolean)
                        .join(' ') || undefined
                    }
                    onChange={(event) => {
                      setCustomEntry(customFeeEntry(event.target.value));
                      setCustomError(undefined);
                    }}
                    onKeyDown={(event) => {
                      if (event.key !== 'Enter') return;
                      event.preventDefault();
                      applyCustom();
                    }}
                    className="min-h-[48px] w-full min-w-0 rounded-[12px] border border-dfxGray-500 bg-white px-3 text-base font-semibold tabular-nums text-dfxBlue-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-dfxBlue-800"
                  />
                  {/* The colours follow the state: the wallet shell paints every bg-dfxBlue-800 text-white button in
                      its accent, also a disabled one (wallet-design.css). */}
                  <button
                    type="button"
                    disabled={!hasCustomFeeEntry(customEntry)}
                    onClick={applyCustom}
                    className={`min-h-[48px] rounded-[12px] px-4 text-base font-semibold ${
                      glass
                        ? 'border border-dfxGray-500 bg-white'
                        : hasCustomFeeEntry(customEntry)
                          ? 'bg-dfxBlue-800 text-white'
                          : 'bg-dfxGray-400 text-dfxGray-800'
                    }`}
                  >
                    {t('Apply')}
                  </button>
                  {customError !== undefined ? (
                    <p
                      id={customErrorId}
                      role="alert"
                      className="col-span-2 text-sm leading-[1.43] text-dfxRed-100"
                      data-testid="passkey-custom-fee-error"
                    >
                      {t(customError.text, customError.values)}
                    </p>
                  ) : customPending ? (
                    <p id={applyHintId} className="col-span-2 text-sm leading-[1.43] text-dfxGray-800">
                      {t(CUSTOM_APPLY_HINT)}
                    </p>
                  ) : null}
                </div>
              ) : null}
            </fieldset>
            {estimateChanged && !busyReview && stage !== 'send-failed' ? (
              <p className="text-sm leading-[1.43] text-dfxGray-800" data-testid="passkey-send-fee-changed">
                {t(FEE_ESTIMATE_CHANGED_NOTE, {
                  option: t(typeof feeRate === 'string' ? FEE_LABELS[feeRate] : 'Ultra'),
                  rate: feeRateText(newEstimate, separator),
                })}
              </p>
            ) : null}
            {feesFailed ? (
              <p className="text-sm leading-[1.43] text-dfxGray-800">{t('Fee estimates are not available.')}</p>
            ) : null}
          </>
        ) : null}
        {glass && amountRetry ? changeAmount : null}
        {stage === 'review-error' && !review && !glass ? (
          // A refused prepare (for example InsufficientFunds) keeps what the person asked for on the screen, so the
          // page is never empty: the requested amount (not for Send everything) and the recipient.
          <div className="grid gap-4" data-testid="passkey-send-review-request">
            {satsAmount !== undefined && satsAmount !== 'max' ? (
              <p className="passkey-review-value pt-4 text-center font-bold leading-[1.1] tabular-nums text-dfxBlue-800">
                {shownAmount(satsAmount)}
              </p>
            ) : null}
            {amountRetry ? changeAmount : null}
            <dl className="overflow-hidden rounded-[16px] bg-dfxGray-300">
              <div className="grid min-h-[44px] grid-cols-[auto_minmax(0,1fr)] items-center gap-3 px-4 py-2">
                <dt className="text-base text-dfxBlue-400">{t('To')}</dt>
                <dd className="min-w-0 text-right text-base font-semibold text-dfxBlue-800">
                  <GroupedAddress address={destination.trim()} />
                </dd>
              </div>
            </dl>
          </div>
        ) : null}
        {review ? (
          <>
            {glass ? (
              <SendFacts
                facts={[
                  {
                    label: t('Network fee'),
                    value: shownAmount(review.fee),
                    sub: shownFiat && feeFiat(shownFiat),
                    testId: 'passkey-review-fee',
                  },
                ]}
              />
            ) : (
              <SendLines lines={rows.map(([label, value]) => ({ label, value }))} />
            )}
            {reviewDetails}
            {highFee.length > 0 ? (
              // A warning, not a refusal: the payment can be sent once the user confirms the fee explicitly.
              <div
                role="alert"
                data-testid="passkey-send-high-fee"
                className="grid gap-2 rounded-[16px] bg-[#fdf3e1] p-3 text-left text-dfxBlue-800"
              >
                <strong className="block text-base font-semibold leading-[24px]">{t(HIGH_FEE_TITLE)}</strong>
                <p id={highFeeId} className="text-sm leading-[20px]">
                  {highFee.map((reason) => t(reason === 'share' ? HIGH_FEE_SHARE_TEXT : HIGH_FEE_RATE_TEXT)).join(' ')}
                </p>
                <label className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-2 text-sm font-semibold leading-[20px]">
                  <input
                    type="checkbox"
                    className="mt-0.5 h-5 w-5"
                    checked={!highFeeOpen}
                    onChange={(event) => setConfirmedHighFee(event.target.checked ? review : undefined)}
                  />
                  <span>{t(HIGH_FEE_CONFIRM)}</span>
                </label>
              </div>
            ) : null}
          </>
        ) : null}
      </ReviewFrame>
    );
  }

  if (stage === 'lightning') {
    // Not in SendStageFrame: a payment is often longer than the screen, and that frame cuts off taller content when the
    // window changes and takes away the page's space below. Here the page scrolls like any other.
    return (
      <div className={`${flow} gap-3`} data-testid="passkey-send-lightning">
        {/* The stage is only entered with the view (see the initial stage and resolveDestination). */}
        <LightningBackContext.Provider value={registerLightningBack}>
          {(lightning as NonNullable<typeof lightning>)(handover, leaveLightning)}
        </LightningBackContext.Provider>
      </div>
    );
  }

  if (stage === 'openCryptoPay') {
    // Not in SendStageFrame either: the view also shows the Lightning payment of the link.
    return (
      <div className={`${flow} gap-3`} data-testid="passkey-send-ocp">
        {/* The stage is only entered with the view and a link (resolveDestination). */}
        <LightningBackContext.Provider value={registerLightningBack}>
          {openCryptoPay?.(payLink as OpenCryptoPayLink, leaveLightning)}
        </LightningBackContext.Provider>
      </div>
    );
  }

  if (glass && (stage === 'amount' || stage === 'preparing')) {
    // An amount that stands in a currency keeps it, also when the display currency changes meanwhile.
    const display = fiatAmount ? (fiatUnit ?? (fiat as SendFiat).currency) : undefined;
    const enteredFiat = fiatUnit ? prices[fiatUnit] : undefined;
    const counterSats = liveSats === 'max' ? availableSats : liveSats;
    // Send everything without a known balance: no figure, and never a zero.
    const maxUnknown = sendMax && availableSats === undefined;
    const enteredBtc = btcText(counterSats ?? 0, separator);
    const availableFiat =
      fiatUnit && availableSats !== undefined ? satsToFiat(availableSats, priceOf(fiatUnit), '.', 'down') : undefined;
    return (
      <PasskeySendForm
        busy={stage === 'preparing'}
        amount={{
          inputRef: glassAmountRef,
          value: sendMax ? maxText : amount,
          onChange: editAmount,
          label: fiatUnit
            ? t('Amount ({{currency}})', { currency: fiatUnit })
            : t(unit === 'btc' ? 'Amount (BTC)' : 'Amount (sats)'),
          unit: fiatUnit ?? (unit === 'btc' ? 'BTC' : t('sats')),
          units: display
            ? [
                { value: 'BTC', label: 'BTC', ready: true },
                { value: display, label: display, ready: priceOf(display) !== undefined },
              ]
            : [],
          onUnit: (next) => {
            editAmount();
            enterIn(next === 'BTC' ? 'btc' : (next as WalletCurrency));
          },
          error:
            dust && satsAmount !== '0'
              ? t(AMOUNT_BELOW_DUST, { amount: shownAmount(dustLimit as number) })
              : overBalance
                ? t(OVER_BALANCE)
                : undefined,
          missing: satsAmount === undefined || satsAmount === '0',
          counter: fiatUnit ? (
            <p data-testid="passkey-amount-btc">
              {maxUnknown ? '\u00a0' : `≈ ${enteredBtc} BTC`}
              {enteredFiat?.testValue ? <span className="block">{t(TEST_VALUE_HINT)}</span> : null}
              {enteredFiat?.stale ? <span className="block">{t(PRICES_NOT_CURRENT)}</span> : null}
            </p>
          ) : fiat === undefined ? null : amountFiat !== undefined ? (
            fiatLine(amountFiat.value, amountFiat.testValue, '', 'passkey-amount-fiat', amountFiat.stale)
          ) : (
            // The line keeps its height while wallet-api answers; the value of no amount is known.
            <p>{counterSats === undefined && !maxUnknown ? formatFiatValue('0', fiat.currency, locale) : '\u00a0'}</p>
          ),
          available:
            availableSats === undefined || availableSats === ''
              ? undefined
              : fiatUnit && availableFiat !== undefined
                ? t('Available {{amount}}', { amount: formatFiatValue(availableFiat, fiatUnit, locale) })
                : unit === 'btc'
                  ? t('Available {{amount}} BTC', { amount: btcText(availableSats, separator) as string })
                  : t('Available {{amount}} sats', { amount: availableSats }),
          max: sendMax,
          onMax: () => {
            editAmount();
            setSendMax((on) => !on);
          },
          onReceive,
        }}
        address={{
          label: t(lightning ? SEND_RECIPIENT_TEXTS_ANY.manualLabel : 'Bitcoin address'),
          recognised: destination,
          // Not a BIP21 URI, which may go on after its address.
          isAddress: (value) => !value.includes(':') && recipientReason(value) === undefined,
          onEnter: (value) => {
            const reason = checkDestination ? undefined : recipientReason(value);
            setDestinationError(reason);
            if (reason === undefined) selectDestination(value);
          },
          error: destinationError === undefined ? undefined : t(destinationError),
          checking,
          onChange: () => {
            setDestination('');
            setOnChainFallback(undefined);
            setAmountFromCode(false);
          },
          onScan: () => {
            setDestinationError(undefined);
            goToScan();
          },
        }}
        notices={
          <>
            {onChainFallback !== undefined ? (
              <p role="note" className="wtk-notice" data-testid="passkey-send-fallback" data-reason={onChainFallback}>
                <span>
                  <b className="font-semibold">{t(SEND_FALLBACK_TITLE)}</b> {t(SEND_FALLBACK_REASONS[onChainFallback])}{' '}
                  {t(SEND_FALLBACK_HINT)}
                </span>
              </p>
            ) : null}
            {checking ? (
              <p role="status" className="wtk-micro" data-testid="passkey-send-checking">
                {t(DESTINATION_CHECKING)}
              </p>
            ) : null}
            {/* A payment being prepared ends on its review: no way into the Lightning view until then. */}
            {lightning && lightningOpen ? (
              <fieldset className="contents" disabled={stage === 'preparing'}>
                {lightningOpen(showLightning)}
              </fieldset>
            ) : null}
          </>
        }
        hint={sendMax ? t(SEND_ALL_NOTE) : amountFromCode ? t(AMOUNT_FROM_CODE) : undefined}
        onContinue={continueToReview}
      />
    );
  }

  if (stage === 'amount' || stage === 'preparing') {
    // The chip names the unit and the one it switches to; the two labels of BTC and sats stay as before the switch.
    const nextUnit: EntryUnit = fiatAmount ? nextEntryUnit(entryUnit, units) : unit === 'btc' ? 'sats' : 'btc';
    const unitName = (shown: EntryUnit): string => (shown === 'btc' ? 'BTC' : shown === 'sats' ? t('sats') : shown);
    const unitLabel =
      entryUnit === 'btc' && nextUnit === 'sats'
        ? t('BTC, switch to sats')
        : entryUnit === 'sats' && nextUnit === 'btc'
          ? t('sats, switch to BTC')
          : t('{{from}}, switch to {{to}}', { from: unitName(entryUnit), to: unitName(nextUnit) });
    // A fiat entry shows the BTC it sends, and the balance in that currency.
    const fiatPrice = fiatUnit ? prices[fiatUnit] : undefined;
    const enteredBtc =
      fiatUnit && liveSats !== undefined && liveSats !== 'max' ? btcText(liveSats, separator) : undefined;
    // Rounded down, so typing the shown balance never exceeds the balance in sats.
    const availableFiat =
      fiatUnit && availableSats !== undefined ? satsToFiat(availableSats, priceOf(fiatUnit), '.', 'down') : undefined;
    return (
      <SendStageFrame
        scrollRef={scrollRef}
        className={`${flow} passkey-amount-view min-h-0 gap-3`}
        testId="passkey-send-amount"
      >
        <div className="grid min-h-[52px] grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 rounded-[16px] bg-dfxGray-300 px-4 py-2">
          <span className="text-sm text-dfxBlue-400">{t('To')}</span>
          <span className="passkey-amount-address block min-w-0 truncate font-mono text-sm font-normal leading-[1.43] text-dfxBlue-800">
            {shortMiddle(destination)}
          </span>
          <button type="button" className="min-h-[44px] px-2 text-sm font-semibold text-dfxBlue-800" onClick={goToScan}>
            {t('Change')}
          </button>
        </div>
        {onChainFallback !== undefined ? (
          <div
            role="note"
            className="grid gap-1 rounded-[12px] border border-dfxRedBlue-400 bg-white p-3 text-sm leading-[1.43] text-dfxBlue-800"
            data-testid="passkey-send-fallback"
            data-reason={onChainFallback}
          >
            <b className="font-semibold">{t(SEND_FALLBACK_TITLE)}</b>
            <span>{t(SEND_FALLBACK_REASONS[onChainFallback])}</span>
            <span>{t(SEND_FALLBACK_HINT)}</span>
          </div>
        ) : lightning !== undefined ? (
          <p className="text-sm leading-[1.43] text-dfxBlue-800" data-testid="passkey-send-on-chain">
            <b className="font-semibold">{t(SEND_ON_CHAIN)}</b> {t(SEND_ON_CHAIN_HINT)}
          </p>
        ) : null}
        <div className="grid w-full min-w-0 justify-items-center gap-2">
          {sendMax ? (
            <p className="passkey-amount-field relative block w-full rounded-[16px] border border-dfxGray-500 bg-white text-center">
              <span className="passkey-send-all-note absolute inset-x-0 top-1/2 w-full -translate-y-1/2 px-4 text-base font-semibold leading-[1.3] text-dfxBlue-800">
                {t(SEND_ALL_NOTE)}
              </span>
            </p>
          ) : btcAmount ? (
            // The unit button sits in the field; the input keeps the same room on both sides, so the digits stay
            // centred and the font fit shrinks them before they reach the button.
            <div className="passkey-amount-field relative block w-full">
              <input
                type="text"
                ref={amountInputRef}
                inputMode={unit === 'btc' ? 'decimal' : 'numeric'}
                aria-label={
                  fiatUnit
                    ? t('Amount ({{currency}})', { currency: fiatUnit })
                    : t(unit === 'btc' ? 'Amount (BTC)' : 'Amount (sats)')
                }
                aria-describedby={amountDescribedBy}
                aria-invalid={dust || undefined}
                value={amount}
                disabled={stage === 'preparing'}
                placeholder="0"
                onChange={(event) => {
                  setAmountFromCode(false);
                  setSendMax(false);
                  setKeptSats(undefined);
                  setAmount(event.target.value);
                }}
                className="passkey-amount-input h-full w-full rounded-[16px] border border-dfxGray-500 bg-white text-center font-bold tabular-nums text-dfxBlue-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-dfxBlue-800 disabled:bg-white"
              />
              <button
                type="button"
                className="passkey-amount-unit absolute right-2 top-1/2 min-h-[44px] min-w-[60px] -translate-y-1/2 rounded-[12px] bg-dfxGray-300 px-3 text-base font-semibold text-dfxBlue-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-dfxBlue-800 disabled:text-dfxGray-800"
                aria-label={unitLabel}
                disabled={stage === 'preparing'}
                onClick={switchUnit}
              >
                {unitName(entryUnit)}
              </button>
            </div>
          ) : (
            <label className="passkey-amount-field relative block w-full">
              <span className="sr-only">{t('Amount (sats)')}</span>
              <input
                type="text"
                ref={amountInputRef}
                inputMode="numeric"
                aria-label={t('Amount (sats)')}
                aria-describedby={amountDescribedBy}
                aria-invalid={dust || undefined}
                value={amount}
                disabled={stage === 'preparing'}
                placeholder="0"
                onChange={(event) => {
                  setSendMax(false);
                  setAmountFromCode(false);
                  setAmount(event.target.value);
                }}
                className="h-full w-full rounded-[16px] border border-dfxGray-500 bg-white text-center font-bold tabular-nums text-dfxBlue-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-dfxBlue-800 disabled:bg-white"
              />
              <span className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2 text-base font-semibold text-dfxGray-800">
                {t('sats')}
              </span>
            </label>
          )}
          {dust ? (
            <p
              id={dustId}
              aria-live="polite"
              data-testid="passkey-send-dust"
              className="text-center text-sm leading-[1.43] text-[#ae445f]"
            >
              {t(AMOUNT_BELOW_DUST, { amount: shownAmount(dustLimit as number) })}
            </p>
          ) : null}
          {amountFiat !== undefined
            ? fiatLine(amountFiat.value, amountFiat.testValue, 'text-center', 'passkey-amount-fiat', amountFiat.stale)
            : null}
          {enteredBtc !== undefined ? (
            <p
              className="text-center text-sm leading-[1.43] tabular-nums text-dfxGray-800"
              data-testid="passkey-amount-btc"
            >
              {`${enteredBtc} BTC`}
              {fiatPrice?.testValue ? (
                <span className="block" data-testid="passkey-amount-btc-test">
                  {t(TEST_VALUE_HINT)}
                </span>
              ) : null}
            </p>
          ) : null}
          {/* The BTC of a fiat entry and the balance in that currency come from the price of one bitcoin: a price
              that is not current (wallet-api's `stale`) carries the mark of the other values (DFXswiss/app#2106). */}
          {fiatPrice?.stale ? (
            <p className="text-center text-sm leading-[1.43] text-dfxGray-800" data-testid="passkey-amount-price-stale">
              {t(PRICES_NOT_CURRENT)}
            </p>
          ) : null}
          {amountFromCode && !sendMax ? (
            <p className="text-sm leading-[1.43] text-dfxGray-800" data-testid="passkey-send-amount-from-code">
              {t(AMOUNT_FROM_CODE)}
            </p>
          ) : null}
          {availableSats !== undefined && availableSats !== '' ? (
            <p className="text-sm leading-[1.43] text-dfxGray-800">
              {fiatUnit && availableFiat !== undefined
                ? t('Available {{amount}}', { amount: formatFiatValue(availableFiat, fiatUnit, locale) })
                : unit === 'btc' && btcText(availableSats, separator) !== undefined
                  ? t('Available {{amount}} BTC', { amount: btcText(availableSats, separator) as string })
                  : t('Available {{amount}} sats', { amount: availableSats })}
            </p>
          ) : null}
          {overBalance ? (
            <p
              role="alert"
              className="text-sm leading-[1.43] text-dfxRed-100"
              data-testid="passkey-amount-over-balance"
            >
              {t(PASSKEY_ERROR_FUNDS)}
            </p>
          ) : null}
        </div>
        <button
          type="button"
          className={`${quiet} passkey-send-all`}
          disabled={stage === 'preparing'}
          aria-pressed={sendMax}
          onClick={() => setSendMax((current) => !current)}
        >
          {t('Send everything')}
        </button>
        {feesFailed ? (
          <p id={feeHelpId} className="text-sm leading-[1.43] text-dfxGray-800">
            {t('Fee estimates are not available.')}
          </p>
        ) : null}
        <div className={`passkey-amount-actions ${actions} max-sm:mt-0`}>
          <button
            type="button"
            className={`${primary} passkey-amount-continue`}
            disabled={stage === 'preparing' || !canContinue}
            aria-busy={stage === 'preparing' || undefined}
            onClick={continueToReview}
          >
            {t('Continue')}
          </button>
        </div>
      </SendStageFrame>
    );
  }

  return (
    <PasskeyRecipientCapture
      key={captureKey}
      scrollRef={scrollRef}
      busy={sellBusy || checking}
      onSelect={selectDestination}
      // Without the form behind it (a kept payment) the camera keeps its own fields for pasting and typing.
      onManual={glass && !kept ? leaveScan : undefined}
      // wallet-api's destination check decides what a text is; without it the field takes Bitcoin recipients only.
      check={checkDestination ? undefined : recipientReason}
      texts={lightning ? SEND_RECIPIENT_TEXTS_ANY : undefined}
      manualHint={network && !lightning ? bitcoinAddressHint(network) : undefined}
      notices={
        <>
          {lightning && lightningOpen ? lightningOpen(showLightning) : null}
          {dfxUnreachable ? (
            <DangerNotice
              testId="passkey-send-dfx"
              title={t('DFX could not be reached')}
              hint={t('Your wallet is fine. Try again in a moment.')}
            />
          ) : null}
          {checking ? (
            <p role="status" className="text-sm leading-[1.43] text-dfxBlue-800" data-testid="passkey-send-checking">
              {t(DESTINATION_CHECKING)}
            </p>
          ) : null}
          {destinationError !== undefined ? (
            <DangerNotice
              testId="passkey-send-destination-error"
              title={t(DESTINATION_REFUSED)}
              hint={t(destinationError)}
            />
          ) : null}
        </>
      }
      tiles={
        <>
          <button type="button" disabled className={`${RECEIVE_TILE} passkey-send-tile`}>
            <svg
              viewBox="0 0 24 24"
              className={TILE_ICON}
              fill="none"
              stroke="currentColor"
              strokeWidth="1.75"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M6 3h12a1 1 0 011 1v16a1 1 0 01-1 1H6a1 1 0 01-1-1V4a1 1 0 011-1zM12 8.5a2 2 0 110 4 2 2 0 010-4zM8.5 16.5c.7-1.6 2-2.4 3.5-2.4s2.8.8 3.5 2.4M3 7h2M3 12h2M3 17h2" />
            </svg>
            {t('Contacts')}
          </button>
          <button
            type="button"
            onClick={() => onSell?.()}
            disabled={sellDisabled || sellBusy}
            aria-busy={sellBusy || undefined}
            className={`${RECEIVE_TILE} passkey-send-tile`}
          >
            <BankMark />
            {t(sellBusy ? 'Opening…' : 'To bank')}
          </button>
        </>
      }
    />
  );
}
