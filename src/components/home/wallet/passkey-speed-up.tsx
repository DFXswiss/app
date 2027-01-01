import type { WalletBitcoinFees, WalletSubmitConfirmation } from '@dfx.swiss/core';
import type { BitcoinSend, BitcoinSpeedUpTarget, PreparedBitcoinSpeedUp } from '@dfx.swiss/wallet';
import { useContext, useEffect, useId, useRef, useState, type JSX } from 'react';
import { FeatureFlags } from '../../../config/feature-flags';
import { decimalSeparator, formatBtc, MAX_ADDRESSES } from './passkey-bitcoin';
import { PASSKEY_CONFIRM_CANCELLED } from './passkey-confirm-request';
import {
  PASSKEY_ERROR_FEE_RATE,
  PASSKEY_ERROR_SPEED_UP_RATE_TOO_LOW as SPEED_UP_RATE_TOO_LOW,
  passkeyErrorCode,
  passkeyRefusedAfterSent,
  speedUpErrorMessage,
} from './passkey-error-text';
import { formatFiatValue, PRICES_NOT_CURRENT, reviewFiat, withPrepareFiat } from './passkey-fiat-value';
import { GlassDesignContext } from './passkey-glass/context';
import { GlassDisclosure } from './passkey-glass/page-parts';
import { holdWalletLock } from './passkey-guard';
import { isWalletCurrency, readWalletCurrency, type WalletCurrency } from './passkey-price';
import { SALE_SPEED_UP_RATE_EVERYTHING, SALE_SPEED_UP_REVIEW_BODY, SALE_SPEED_UP_REVIEW_TITLE } from './passkey-sale';
import { getOpenPasskey } from './passkey-session';
import { endedNote, FEE_CHANGED_NOTE, prepareEnded, retryKeptPayment, sendEnded } from './passkey-submit';
import {
  applicableCustomFeeRate,
  CUSTOM_APPLY_HINT,
  CUSTOM_FEE_RANGE_ERROR,
  customFeeEntry,
  feeRateText,
  HIGH_FEE_CONFIRM,
  HIGH_FEE_RATE_TEXT,
  HIGH_FEE_SHARE_TEXT,
  HIGH_FEE_TITLE,
  highFeeReasons,
  sendableFeeRate,
} from './passkey-transfer';
import TxReviewPage, { REVIEW_ACTIONS, type ReviewedTx } from './passkey-tx-review';
import { TEST_VALUE_HINT } from './passkey-wallet-card';
import { createWalletClient } from './wallet-client';

export const SPEED_UP_TITLE_OUTGOING = 'Speed up this payment?';
export const SPEED_UP_TITLE_INCOMING = 'Speed up this incoming payment?';
// The titles of the review as a page of its own (glass design).
export const SPEED_UP_PAGE_OUTGOING = 'Speed up payment';
export const SPEED_UP_PAGE_INCOMING = 'Speed up incoming payment';
export const SPEED_UP_PAGE_SALE = 'Speed up sale';
export const SPEED_UP_BODY_OUTGOING =
  'The wallet sends this payment again with a higher network fee, so that it is confirmed sooner. Recipient and amount stay the same. Only one of the two transactions can be confirmed.';
// The same on the page of the glass design.
export const SPEED_UP_PAGE_BODY =
  'The wallet sends the payment again with a higher fee. Amount and recipient stay the same, only one of the two is confirmed.';
export const SPEED_UP_BODY_INCOMING =
  'The wallet sends the incoming amount on to itself with a higher network fee. That fee also pays for the incoming payment, so both are confirmed sooner.';
// The hint on the incoming review (DFXswiss/app#2016 and DFXswiss/wallet-api#169: Send spends unconfirmed outputs). A
// prepared child of this review shows only that wallet-api can spend this payment's outputs in a child: its planner takes
// the named parent's outputs alone (planChildPaysForParent). An ordinary send selects coins across the wallet (confirmed
// ones first, then the largest unconfirmed ones) and checks the ancestor limits of all its unconfirmed inputs together
// (selectWithPackageFee, packageFeeDeficit), so it may be refused with TooManyUnconfirmedAncestors where the child is
// prepared. Whether an amount can be sent on is wallet-api's answer alone, and the app rebuilds no coin selection: the
// hint promises no send. It says that the amount does not have to be sped up to be used, that the wallet can usually
// send it on while it is unconfirmed, and that Send shows whether that is possible right now (Send's prepare shows
// wallet-api's refusal, PASSKEY_ERROR_UNCONFIRMED_CHAIN among them, before anything is signed). A capability of
// wallet-api that answers whether an amount can be sent on is a follow-up there. The hint shows from the first prepared
// child of this review on (before that the review may still end with a refusal of the speed-up), only while the newest
// account answer still offers the speed-up (the review's `offered`), and neither while the speed-up is being sent nor
// after a submit that failed or whose outcome is unknown.
export const SPEED_UP_INCOMING_HINT =
  'An unconfirmed incoming amount does not have to be sped up to be used. The wallet can usually send it on while it is unconfirmed, and Send shows whether that is possible right now.';
export const SPEED_UP_PREPARING = 'Preparing the speed-up…';
export const SPEED_UP_SENDING = 'Sending the speed-up…';
export const SPEED_UP_SENT = 'The speed-up was sent. Its status is shown on this page.';
export const SPEED_UP_MAY_BE_SENT = 'The speed-up may have been sent. Try again submits this same speed-up again.';
// A refused submit changes nothing about the transaction, whatever state it is in now (it may also have been confirmed),
// except one the network had taken before (SPEED_UP_REFUSED_AFTER_SENT).
export const SPEED_UP_NOT_SENT = 'The speed-up was not sent. Nothing changed for this transaction.';
// The network had taken the speed-up and now refuses it (passkeyRefusedAfterSent): which of the two transactions is
// confirmed is open.
export const SPEED_UP_REFUSED_AFTER_SENT =
  'The Bitcoin network had accepted this speed-up and now refuses it. It may still be confirmed. Please check the status in the history.';
// The sentence of a speed-up that can no longer be sent (prepareEnded) promises no button: the page adds
// SPEED_UP_EXPIRED_NEW below it only while it offers Speed up (passkey-tx-detail.tsx), since a later answer may no longer
// offer it, and nothing is offered offline or while the page reads again. The review ends with it only when the speed-up
// prepared again (SPEED_UP_PREPARED_AGAIN) ends the same way.
export const SPEED_UP_EXPIRED = 'This speed-up can no longer be sent. Nothing was sent.';
export const SPEED_UP_EXPIRED_NEW = 'Speed up prepares a new one.';
// Shown with the review prepared again after the confirmed speed-up could no longer be sent.
export const SPEED_UP_PREPARED_AGAIN =
  'This speed-up had to be prepared again. Nothing was sent. Check it and confirm again.';
// Shown with the review prepared again after the confirmation's prepare differed from the shown one in anything
// sameSpeedUp compares (a figure, but also only the test-value hint or the mark of a price that is not current), or after
// the device refused it (`speed-up-mismatch`, or `prepare-changed` of @dfx.swiss/wallet 2.0.0-beta.10: the prepare changed
// after its review). It names no figure, so it is true in every one of these cases.
export const SPEED_UP_CHANGED = 'The details of the speed-up changed. Check them and confirm again.';
// The app's check between the passkey confirmation and the signature refused (`sign-check-refused` of @dfx.swiss/wallet
// 2.0.0-beta.10; wallet-client.ts openSessionCheck): the wallet was locked or signed out, or another session opened, while
// the passkey was asked. Nothing was signed, the package released the speed-up, and the transaction is as it was. The
// payment's text (start the payment again) is not true here.
export const SPEED_UP_SIGN_CHECK_REFUSED =
  'This speed-up can no longer be signed. Nothing was sent, and this transaction stays as it is. Please start the speed-up again.';
// What FeeRateTooLow's `min` means: on wallet-api develop (the contract of DFXswiss/wallet-api#204, merged) the first
// 0.1 step from the rate asked upward that its rate guards do not refuse (lowestAcceptedRate; a lower rate that needs
// fewer coins may also be accepted: the accepted rates need not be one range); from a wallet-api before #204, which the
// app still reads, the one floor of a replacement (every lower rate refused). So the sentences name the rate asked as
// not possible and `min` as the next rate from it upward, never as the lowest one.
// The review never prepares at `min` by itself (CONTRIBUTING.md, "Where the logic lives": no request the customer did not
// ask for): it puts `min` into the rate field with SPEED_UP_RATE_MIN, and the customer applies it. The row «New fee rate»
// of a prepare at `min` shows the rate wallet-api reports for the prepared fee (newFeeRate), which it rounds up to whole
// satoshis and the rate to 0.1 again, so it may be a step above `min`: both are true.
// ParentFeeSufficient of a child: the review stays open with the rate field and prepares nothing until a higher rate is
// applied. The sentence says only what holds under both rules of wallet-api: wallet-api develop (since
// DFXswiss/wallet-api#204, merged) answers it for every rate up to `currentFeeRate`, the parent's package rate ROUNDED UP
// to 0.1 sat/vB, so the transaction may pay slightly less than the rate asked (300 sat / 141 vB is 2.13, refused at
// 2.2); a wallet-api before #204 answered it when the parent and its unconfirmed ancestors already paid the rate asked
// (`packageFeeDeficit` 0). It never says that the
// transaction already pays the rate, nor how its current rate is figured. Under both rules every lower rate is refused
// as well, so only a higher one can help; whether one within the bounds does is wallet-api's word.
export const SPEED_UP_RATE_PAID =
  'At {{rate}} sat/vB this transaction cannot be sped up. Only a higher fee rate can speed it up.';
// The same refusal at the highest rate the field accepts (`max`, from wallet-api's newest answer: fieldBounds): every
// lower rate is refused the same way (under both rules above), so the review ends with this sentence instead of asking
// for a higher rate. It names that maximum, so it stays true when wallet-api's maximum (a multiple of the live fast
// estimate) has risen since: it speaks of the rates up to it, not of what wallet-api would take now.
export const SPEED_UP_RATE_PAID_AT_MAX = 'No fee rate up to {{max}} sat/vB can speed up this transaction.';
// A refusal of the rate asked (FeeRateTooLow, FeeRateOutOfRange, ParentFeeSufficient) while wallet-api named no bounds
// of a fee rate: the review offers no rate field then (speedUpRateBounds), so the sentence asks for no other rate, which
// the customer could not choose; it names only the rate asked and that nothing else can be chosen here now.
export const SPEED_UP_RATE_NOT_OFFERED =
  'At {{rate}} sat/vB this transaction cannot be sped up, and no other fee rate can be chosen here right now. Please try again later.';
// The refusals of the rate asked: their own sentences ask for another rate, so without a rate field they end the
// review with SPEED_UP_RATE_NOT_OFFERED.
const RATE_CODES = ['FeeRateTooLow', 'FeeRateOutOfRange', 'ParentFeeSufficient'];
// The refusals of a prepare that depend on the rate asked for (rateRefusal): the review stays open with the rate field
// and the sentence, which names that rate. Each says a lower rate may help only where a lower rate can.
// FeeRateTooLow: the rate asked and the next one to try, `min` (above), which the field then holds.
export const SPEED_UP_RATE_MIN =
  'At {{requested}} sat/vB this speed-up is not possible. The next fee rate to try is {{rate}} sat/vB.';
// InsufficientFunds (planSpeedUp): change and confirmed coins do not cover the fee at this rate; a lower rate costs less.
export const SPEED_UP_RATE_FUNDS =
  'At {{rate}} sat/vB the higher network fee cannot be paid from the confirmed coins of this wallet. A lower fee rate, still above the current one, may be payable.';
// The same at the rate wallet-api named (`min` of FeeRateTooLow): the rates from the one asked for up to it are refused,
// so the sentence advises no lower rate, and it claims nothing of rates below the one asked.
export const SPEED_UP_RATE_FUNDS_AT_MIN =
  'At {{rate}} sat/vB the higher network fee cannot be paid from the confirmed coins of this wallet.';
// SpeedUpSendsEverything: no change, and no confirmed coin worth more than its own network fee at this rate (wallet-api
// leaves such coins out by the rate). Whether a lower rate helps depends on coins the customer cannot see: no advice.
export const SPEED_UP_RATE_EVERYTHING =
  'At {{rate}} sat/vB this payment cannot be sped up: it sent everything, and the wallet has no further confirmed coins worth more than their own network fee at this rate.';
// PsbtTooLarge of a payment's speed-up (planSpeedUp): the coins the fee at this rate needs do not fit one transaction.
export const SPEED_UP_RATE_TOO_LARGE =
  'At {{rate}} sat/vB the speed-up would need more coins than fit into one transaction of this wallet. A lower fee rate may need fewer coins.';
// The same at the rate wallet-api named: no lower rate is advised (as SPEED_UP_RATE_FUNDS_AT_MIN).
export const SPEED_UP_RATE_TOO_LARGE_AT_MIN =
  'At {{rate}} sat/vB the speed-up would need more coins than fit into one transaction of this wallet.';
// TooManyUnconfirmedAncestors of a payment's speed-up (planSpeedUp): wallet-api checks the ancestor limits with the
// smallest replacement and again for each further coin the fee at this rate needs (planCoins, AncestorPackage.deficit),
// so a lower rate, which may need fewer coins, may fit. The code does not tell the two apart, so the sentence says only
// what holds for both: at this rate the limits are exceeded, and a lower rate may fit. For an incoming transaction the
// child's size does not depend on the rate (planChildPaysForParent), so the refusal ends the review there.
export const SPEED_UP_RATE_ANCESTORS =
  'At {{rate}} sat/vB the speed-up would depend on too many unconfirmed transactions. A lower fee rate may fit.';
// The same at the rate wallet-api named: no lower rate is advised (as SPEED_UP_RATE_FUNDS_AT_MIN).
export const SPEED_UP_RATE_ANCESTORS_AT_MIN =
  'At {{rate}} sat/vB the speed-up would depend on too many unconfirmed transactions.';
// FeeRateTooLow whose `min` is above the highest rate the field accepts (`max`, fieldBounds): no rate from the one asked
// up to that maximum is possible, so the review ends with this sentence instead of offering a rate it would refuse. It
// names the rates, so it stays true when wallet-api's maximum has risen since its last answer (wallet-api develop, since
// DFXswiss/wallet-api#204, names `min` only up to its own current maximum and answers 409 SpeedUpNotPossible beyond
// it), and claims nothing of
// rates below the one asked.
export const SPEED_UP_RATE_ABOVE_MAX =
  'At {{requested}} sat/vB this speed-up is not possible, and the next fee rate to try, {{rate}} sat/vB, is above {{max}} sat/vB, the highest fee rate offered here.';
// OutputBelowCost of a child: the fee at this rate would leave less than the smallest output wallet-api sends (its dust
// limit), a remainder above zero included; a lower rate costs less.
export const SPEED_UP_RATE_TOO_SMALL =
  'At {{rate}} sat/vB too little of this incoming amount would remain after the network fee. A lower fee rate, still above the rate it pays already, may speed it up.';
export const SPEED_UP_CONFIRM = 'Speed up';
export const SPEED_UP_KEEP = 'Keep as it is';
export const SPEED_UP_RETRY = 'Try again';
export const SPEED_UP_APPLY = 'Apply';
export const SPEED_UP_CURRENT_RATE = 'Current fee rate';
export const SPEED_UP_NEW_RATE = 'New fee rate';
export const SPEED_UP_RATE = 'Fee rate';
export const SPEED_UP_PREVIOUS_RATE = 'previously {{rate}} sat/vB';
export const SPEED_UP_ADDITIONAL_FEE = 'Additional network fee';
export const SPEED_UP_TOTAL_FEE = 'New total network fee';
export const SPEED_UP_RECIPIENT = 'Recipient';
export const SPEED_UP_AMOUNT = 'Amount';
export const SPEED_UP_REMAINING = 'Stays in your wallet';
export const SPEED_UP_OFFLINE = 'You are offline. Sending, receiving and changes need a connection.';
// The last config read turned wallet-api's switch bitcoinSpeedUp off, or failed, while the review was open and nothing was
// signed yet: the review ends with this sentence, and nothing it prepared stays reserved (passkey-speed-up-state.ts: what
// is offered, the review and its requests included, follows the last config read). It speaks of now, so the page shows it
// only until it offers Speed up again (passkey-tx-detail.tsx, the rule of its end sentences).
export const SPEED_UP_SWITCHED_OFF = 'Speeding up is not available right now. Nothing was sent.';
// The newest account answer was read and no longer offers this speed-up (`offered`: a version in a block, a
// cancellation, wallet-api's `speedUp.possible` false) while nothing of the review is signed: the review ends, and the
// page shows this sentence where it shows no reason of the row's own (passkey-tx-detail.tsx). It speaks of now, so the
// page shows it only until it offers Speed up again.
export const SPEED_UP_NOT_OFFERED_NOW = 'This transaction cannot be sped up right now. Nothing was sent.';
// A background read of the account failed while the review was open and nothing of it was signed: the capability is
// unknown, so the review ends (REVIEW.md: an action is not shown while its capability is unknown). The sentence reports
// what happened and stays true when a later read offers Speed up again, so it stays until the next click.
export const SPEED_UP_READ_FAILED =
  'The latest state of this transaction could not be loaded, so the speed-up was stopped. Nothing was sent.';
// The line above a sentence the review ended with (onEnded) once the page offers Speed up again: that sentence may speak
// of the transaction as it was at the click, so it is named the answer to the last attempt (passkey-tx-detail.tsx, the
// rule of its end sentences).
export const SPEED_UP_END_LEAD = 'Your last attempt to speed up this transaction ended with this message:';

type Translate = (key: string, values?: Record<string, string | number>) => string;

// wallet-api's account answer as the review reads it when it opens (BitcoinSend.receiveAccount).
export type SpeedUpAccount = Awaited<ReturnType<BitcoinSend['receiveAccount']>>;

// The parts of @dfx.swiss/wallet's BitcoinSubmitError this step needs: the speed-up it can submit again.
type SubmitFailure = {
  code: 'submit-unknown' | 'submit-refused';
  prepared: PreparedBitcoinSpeedUp;
  signed: Parameters<BitcoinSend['submit']>[1];
  refusal?: { retryable?: boolean };
  // The confirmation the speed-up was signed after (wallet-api transactionPasskeyConfirmation; the passkey's, or an
  // e-mail session's with its password), as for Cancel payment: Try again sends the same one, so the same signed
  // speed-up needs no second ceremony.
  confirmation?: WalletSubmitConfirmation;
};

// wallet-api's refusals that say the shown state of the transaction is old (confirmed meanwhile, replaced by the
// sender, already spent, cancelled, sped up elsewhere): the page reads wallet-api's answer again, as cancel does.
export const SPEED_UP_STALE_CODES = [
  'PaymentNotFound',
  'PaymentAlreadyConfirmed',
  'PaymentCancelled',
  'CancelPending',
  'PaymentSpentOnward',
  'PaymentNotReplaceable',
  'SpeedUpNotPossible',
  'PaymentSpedUp',
  'ParentNotFound',
  'ParentConfirmed',
  'ParentReplaced',
  'OutputAlreadySpent',
];

// wallet-api's refusals of a prepare that only ask to wait (its RETRY_LATER_CODES but PaymentUnresolved, which names
// another payment still being sent; each `retryable: true`): the sync service has not read the named addresses yet
// (AccountSyncPending: wallet-api starts watching them on the request, and one sync pass later they are read), the chain
// view or the fee estimates are a moment old, or another prepare of the wallet holds the spend lock. The review asks
// nothing again by itself (CONTRIBUTING.md, "Where the logic lives": retries belong in the API): it shows wallet-api's
// sentence above the kept rate field, and the customer applies the rate again, as Try again of the send review asks again.
// Every prepare follows a click (Speed up, Apply, the confirmation, and the one prepare after changed figures).
export const SPEED_UP_WAIT_CODES = ['AccountSyncPending', 'ChainSyncStale', 'FeeEstimatesStale', 'SpendLockBusy'];

export function isWaitRefusal(error: unknown): boolean {
  const code = passkeyErrorCode(error);
  return (
    code !== undefined &&
    SPEED_UP_WAIT_CODES.includes(code) &&
    // A code implies an error object (passkeyErrorCode).
    (error as { retryable?: unknown }).retryable === true
  );
}

function submitFailure(error: unknown): SubmitFailure | undefined {
  const candidate = error as Partial<SubmitFailure> | null;
  return candidate &&
    (candidate.code === 'submit-unknown' || candidate.code === 'submit-refused') &&
    candidate.prepared &&
    candidate.signed
    ? (candidate as SubmitFailure)
    : undefined;
}

// The lowest rate wallet-api names in its refusal FeeRateTooLow (`min`, a multiple of 0.1 sat/vB), read from the
// refusal itself: the wallet files take no value import of @dfx.swiss/core but ApiException (wallet-api-only rule).
export function lowestReplacementRate(error: unknown): number | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const { code, min } = error as { code?: unknown; min?: unknown };
  return code === 'FeeRateTooLow' && typeof min === 'number' && Number.isFinite(min) ? min : undefined;
}

// The bounds wallet-api names in its refusal FeeRateOutOfRange (`min` and `max`), or undefined when it names no usable
// pair: for a rate outside the bounds of a custom fee rate, `custom` of GET fees as of that request (also from a
// wallet-api before DFXswiss/wallet-api#204); on wallet-api develop (since #204, merged) also, for a replacement whose
// rate guards refuse every rate from the one asked up to that maximum, the lowest and the highest step below the asked
// rate they let through. Either way they are
// the newest word on the field's bounds. FeeRateTooLow's `min` is no bound of the field (it is the next rate to try for
// this one speed-up, which the field then holds), and no other refusal names bounds.
export function refusedRateBounds(error: unknown): { min: number; max: number } | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const { code, min, max } = error as { code?: unknown; min?: unknown; max?: unknown };
  if (code !== 'FeeRateOutOfRange' || typeof min !== 'number' || typeof max !== 'number') return undefined;
  // A positive minimum up to a finite maximum (so the minimum is finite too; NaN fails every comparison).
  return min > 0 && min <= max && Number.isFinite(max) ? { min, max } : undefined;
}

// The text of a refused submit: a submit failure always carries a code (its own, or wallet-api's below it). A speed-up
// that can no longer be sent never comes here (prepareAgain).
function refusedText(error: unknown): string {
  const code = passkeyErrorCode(error) as string;
  if (SPEED_UP_STALE_CODES.includes(code)) return speedUpErrorMessage(error);
  return SPEED_UP_NOT_SENT;
}

// The display currency of the fiat lines (switch walletFiatValues), as the receipt reads it: the device's choice while
// walletDataCentral is off, else wallet-api's settings (CHF on any failure).
export async function speedUpCurrency(): Promise<WalletCurrency> {
  if (!FeatureFlags.walletDataCentral) return readWalletCurrency();
  const session = getOpenPasskey();
  if (!session) return 'CHF';
  try {
    const { currency } = await createWalletClient().walletSettings(session);
    return isWalletCurrency(currency) ? currency : 'CHF';
  } catch {
    return 'CHF';
  }
}

// One row of the review's figures: its label, what kind of value it shows, the value, and its value in the display
// currency where it has one. The review renders exactly these rows (SpeedUpFigures), and the confirmation compares
// exactly these rows (sameSpeedUp), so no shown figure can be left out of the comparison.
export interface ShownFigure {
  label: string;
  kind: 'rate' | 'btc' | 'address';
  value: string;
  fiat?: string;
}

// The review's figures of a prepared speed-up: what is paid now, the new rate and fees, for a payment the recipient and
// amount this device proved (`destination`, `amount` of the checked speed-up, never wallet-api's figures), and what
// stays in the wallet; the new total fee and the amount also in the display currency (speedUpFiat). The payment of a
// sale (`sale`, passkey-sale.ts) names no recipient: DFX's deposit address is never shown as one (the confirmation still
// compares it, sameSpeedUp, and the device proves it).
export function shownFigures(
  prepared: PreparedBitcoinSpeedUp,
  currency: WalletCurrency | undefined,
  sale = false,
): ShownFigure[] {
  const p = prepared.prepare;
  const fiat = speedUpFiat(prepared, currency);
  const rows: ShownFigure[] = [
    { label: SPEED_UP_CURRENT_RATE, kind: 'rate', value: String(p.currentFeeRate) },
    { label: SPEED_UP_NEW_RATE, kind: 'rate', value: String(newFeeRate(prepared)) },
    { label: SPEED_UP_ADDITIONAL_FEE, kind: 'btc', value: String(p.additionalFee) },
    { label: SPEED_UP_TOTAL_FEE, kind: 'btc', value: String(p.fee), fiat: fiat?.fee },
  ];
  if (prepared.direction === 'outgoing') {
    if (!sale) rows.push({ label: SPEED_UP_RECIPIENT, kind: 'address', value: prepared.destination });
    rows.push({ label: SPEED_UP_AMOUNT, kind: 'btc', value: prepared.amount.toString(), fiat: fiat?.amount });
  }
  rows.push({ label: SPEED_UP_REMAINING, kind: 'btc', value: String(p.remaining) });
  return rows;
}

// The rate «New fee rate» shows next to «Current fee rate». For a payment that pays for unconfirmed ancestors (wallet-api
// develop, since DFXswiss/wallet-api#204) `currentFeeRate` is the live version's package rate and `feeRate` the
// replacement's own rate (rounded up; the device checks it against the PSBT, BitcoinSend), so the rate of the same kind
// is `packageFeeRate`, the replacement's package rate, rounded down to a rate the transaction reaches. wallet-api sends
// `packageFeeRate` only on the outgoing answer; an incoming answer's `feeRate` is already the child's package rate
// (rounded down). The app reads the field in both directions all the same, a fallback rule should a later wallet-api
// send it on the incoming answer too. A wallet-api without the field and a value that is no positive finite number
// show `feeRate`, as before. Every comparison of the shown rate goes through shownFigures.
export function newFeeRate(prepared: PreparedBitcoinSpeedUp): number {
  const value = (prepared.prepare as { packageFeeRate?: unknown }).packageFeeRate;
  // Number.isFinite is false for anything but a finite number (it converts nothing).
  if (Number.isFinite(value) && (value as number) > 0) return value as number;
  return prepared.prepare.feeRate;
}

// The version a speed-up replaces or pays for: the payment's live version (outgoing) or the parent (incoming).
function replacedVersion(prepared: PreparedBitcoinSpeedUp): string | undefined {
  const p = prepared.prepare as { currentTxid?: string; parentTxid?: string };
  return p.currentTxid ?? p.parentTxid;
}

// The same speed-up as the one shown: every figure the review shows is the same (shownFigures, also the values in the
// display currency, the test-value hint and the mark of a price that is not current), of the same direction, replacing
// the same version, with the same output to the same address. Anything else is shown anew before anything is signed.
export function sameSpeedUp(
  next: PreparedBitcoinSpeedUp,
  shown: PreparedBitcoinSpeedUp,
  currency?: WalletCurrency,
): boolean {
  const key = (prepared: PreparedBitcoinSpeedUp) =>
    JSON.stringify({
      direction: prepared.direction,
      replaced: replacedVersion(prepared),
      destination: prepared.prepare.destination,
      amount: prepared.prepare.amount,
      figures: shownFigures(prepared, currency),
      testValue: speedUpFiat(prepared, currency)?.testValue === true,
      stale: speedUpFiat(prepared, currency)?.stale === true,
    });
  return key(next) === key(shown);
}

// The rates the field accepts: wallet-api's newest word on them during this review (`limits`: the `feeRateLimits` of a
// prepare, or the `min` and `max` of a FeeRateOutOfRange, whichever came last), else `custom` of `GET fees` read when the
// review opened. wallet-api's maximum is a multiple of the live fast estimate and moves, so the newest answer wins. The
// field's range refusal ("Enter a fee rate from … to … sat/vB.") states the field's rule as of that answer; a sentence
// that ends the review names the maximum it used (SPEED_UP_RATE_PAID_AT_MAX, SPEED_UP_RATE_ABOVE_MAX). The lowest rate
// a replacement may pay is wallet-api's word alone: it answers a lower one with FeeRateTooLow and names it (`min`), and
// the review puts that rate into the field for the customer to apply (no arithmetic of the app). A child's lowest rate is wallet-api's word as well: a
// rate it does not take is answered with ParentFeeSufficient and its sentence (SPEED_UP_RATE_PAID). The app derives no
// lower bound of a child from `currentFeeRate`: from a wallet-api before DFXswiss/wallet-api#204 that figure was the sum
// of fees over sizes and a child well below it was accepted (a grandparent of 5,000 sat / 100 vB and a parent of 200 sat /
// 100 vB: 2.1 planned with `currentFeeRate` 26); on wallet-api develop (since #204, merged) it is the parent's package
// rate, and wallet-api's own ParentFeeSufficient is the bound either way. Without either word of wallet-api the app has no bounds and invents none (CONTRIBUTING.md, "The
// app holds no authority": it fails closed): the review then shows no rate field and no sentence that names a minimum
// or a maximum, prepares only at wallet-api's fast rate, and ends with wallet-api's own sentence on any refusal.
export type RateBounds = { min: number; max: number };
export function speedUpRateBounds(
  limits: RateBounds | undefined,
  fees: Pick<WalletBitcoinFees, 'custom'> | undefined,
): RateBounds | undefined {
  return limits ?? fees?.custom;
}

// The review's figures in the display currency: wallet-api's values of the prepare (`fiat`) only while they are the
// checked sats at one price (withPrepareFiat, SEC-277), the amount being what the device proved for a payment and the
// child's output for an incoming transaction, the fee the new total fee. A pair that does not fit shows no fiat line.
export function speedUpFiat(
  prepared: PreparedBitcoinSpeedUp,
  currency: WalletCurrency | undefined,
): ReturnType<typeof reviewFiat> {
  if (!currency) return undefined;
  const p = prepared.prepare;
  const amount = prepared.direction === 'outgoing' ? prepared.amount.toString() : p.amount;
  return reviewFiat(withPrepareFiat({ amount, fee: p.fee }, p).fiat, currency);
}

// A sentence above the figures, with the values of its placeholders. `next`: the sentences after it.
type Note = { text: string; values?: Record<string, string | number>; next?: Omit<Note, 'next'>[] };

type Step =
  | { status: 'preparing' }
  | { status: 'review'; prepared: PreparedBitcoinSpeedUp; rate: number }
  // wallet-api refused the rate asked for (rateRefusal): only the rate field and the refusal, nothing prepared.
  | { status: 'rate'; rate: number }
  | { status: 'sending'; prepared: PreparedBitcoinSpeedUp; rate: number }
  // A submit that may be tried again: Try again, or keep the transaction as it is.
  | { status: 'submit-failed'; failure: SubmitFailure; message: string };

// The refusal of a prepare at `rate` that another rate may avoid, as the sentence the rate step shows above the field
// (every code of the two prepare routes is classified in the pull request text); undefined for a refusal that does not
// depend on the rate, which ends the review. PsbtTooLarge and TooManyUnconfirmedAncestors depend on the rate only for a
// payment (more coins for a higher fee, each checked against the size and the ancestor limits); for an incoming
// transaction they follow from the size of that transaction and its ancestors (childInputs, planChildPaysForParent).
export function rateRefusal(
  error: unknown,
  direction: BitcoinSpeedUpTarget['direction'],
  rate: string,
  // The review of a sale's payment (passkey-sale.ts): a sentence that names the payment names the sale.
  sale = false,
  // `rate` is the lowest rate wallet-api named (`min` of FeeRateTooLow): the rates below it, down to the one asked for,
  // are too low, so no sentence advises a lower rate.
  atMin = false,
): { text: string; values?: Record<string, string> } | undefined {
  const code = passkeyErrorCode(error);
  const min = lowestReplacementRate(error);
  if (code === 'FeeRateTooLow')
    return min === undefined ? { text: SPEED_UP_RATE_TOO_LOW } : { text: SPEED_UP_RATE_MIN };
  if (code === 'FeeRateOutOfRange') return { text: PASSKEY_ERROR_FEE_RATE };
  const texts: Record<string, string> = {
    ParentFeeSufficient: SPEED_UP_RATE_PAID,
    InsufficientFunds: atMin ? SPEED_UP_RATE_FUNDS_AT_MIN : SPEED_UP_RATE_FUNDS,
    SpeedUpSendsEverything: sale ? SALE_SPEED_UP_RATE_EVERYTHING : SPEED_UP_RATE_EVERYTHING,
    OutputBelowCost: SPEED_UP_RATE_TOO_SMALL,
    ...(direction === 'outgoing'
      ? {
          PsbtTooLarge: atMin ? SPEED_UP_RATE_TOO_LARGE_AT_MIN : SPEED_UP_RATE_TOO_LARGE,
          TooManyUnconfirmedAncestors: atMin ? SPEED_UP_RATE_ANCESTORS_AT_MIN : SPEED_UP_RATE_ANCESTORS,
        }
      : {}),
  };
  return code !== undefined && Object.prototype.hasOwnProperty.call(texts, code)
    ? { text: texts[code], values: { rate } }
    : undefined;
}

interface Context {
  addresses: string[];
  fees: WalletBitcoinFees;
  currency?: WalletCurrency;
}

// The review of Speed up (wallet-api's bitcoinSpeedUp), opened only by the click on the page's button. It prepares a
// speed-up at the fast rate, which @dfx.swiss/wallet checks on this device, and shows what is paid now, the new rate and
// fee, the recipient and amount (read from the checked transaction) and what stays in the wallet; a refusal of that rate
// shows wallet-api's sentence above the rate field (with `min` of FeeRateTooLow in the field), and the customer applies a
// rate. Every prepare follows a click: the review asks nothing again by itself. A changed rate prepares anew on Apply.
// While wallet-api's switch reads off (`switchOn`, the last config read) or the browser is offline, the review asks
// nothing: a switch read off before anything is signed ends the review (SPEED_UP_SWITCHED_OFF), offline keeps it with
// the offline sentence and every button that would ask disabled. Speed up signs only through BitcoinSend.speedUp, the
// confirmation point of sending and cancelling, with the fee shown as maxFee: the confirmation prepares again (wallet-api
// supersedes the shown preview with it), and only the same speed-up is confirmed, so the device never signs more than
// shown.
// Between that confirmation and the signature the BitcoinSend of the page (wallet-client.ts, gatedSend) runs the gate of
// every transaction (passkey-transaction-gate.ts, wallet-api's transactionPasskeyConfirmation), exactly as for a payment
// and a cancellation: the session's passkey, or an e-mail session's wallet password (emailTransactionGate); no prompt of
// its own, none for a prepare (the review's prepares never ask), and a declined or failed confirmation
// releases the speed-up and signs nothing (its text ends the review). After the review and again in the tick of the
// signature @dfx.swiss/wallet 2.0.0-beta.10 re-checks the prepare (expired or changed: refused, nothing signed), and after
// the ceremony the page's send runs the app's check that the session is still open (beforeSign, openSessionCheck). The
// wallet lock is held from the click to the end of the submit. Keep, leaving the page and a closed review release every
// prepare. A submit without an outcome keeps the signed speed-up and submits that same one again. Nothing is stored.
// An action is offered only while wallet-api's newest answer offers the capability (REVIEW.md, "The app holds no
// authority"): once the page's newest account answer no longer offers this speed-up (`offered`), a review that has
// signed nothing ends (onWithdrawn), releasing its preview, and nothing of it is prepared or confirmed any more.
export default function PasskeySpeedUp({
  target,
  send,
  t,
  tx = {},
  locale,
  online,
  switchOn,
  onClose,
  onLeave = onClose,
  onSent,
  onRefused,
  onEnded,
  onWithdrawn,
  onAccount,
  sale = false,
  offered = true,
  listed = true,
}: {
  target: BitcoinSpeedUpTarget;
  // The send of a passkey or of an e-mail session (wallet-client.ts WalletBitcoinSend), as for Cancel payment.
  send: BitcoinSend<WalletSubmitConfirmation>;
  t: Translate;
  locale: string;
  online: boolean;
  // wallet-api's switch bitcoinSpeedUp as the last config read says (useSpeedUpEnabled of the page): off after a read
  // that says off or failed.
  switchOn: boolean;
  // Glass design, where the review is a page of its own: what it shows of the transaction until it is prepared, and Back
  // while the speed-up is being sent, which leaves the transaction.
  tx?: ReviewedTx;
  onLeave?: () => void;
  onClose: () => void;
  onSent: () => void;
  onRefused: () => void;
  // The review ended with a refusal that no rate and no second try changes: the page shows the sentence in its place
  // (CONTRIBUTING.md, "Navigation: the way back": no Close at the bottom).
  onEnded: (message: string, values?: Record<string, string>) => void;
  // The newest account answer no longer offers this speed-up (`offered`) while nothing of it is signed: the review ended
  // and released its preview; the page says why (SPEED_UP_READ_FAILED after a failed read, else the row's own reason, or
  // SPEED_UP_NOT_OFFERED_NOW).
  onWithdrawn: () => void;
  // The review's own opening read of the account (receiveAccount), handed to the page before the first prepare: the
  // page shows that answer and says by its own rule (speedUpOfferOf of passkey-tx-detail.tsx) whether it still offers
  // this speed-up. While it does not, no prepare is asked and the review ends by itself (onWithdrawn, the effect below),
  // whatever `offered` still says, or closes when the answer no longer lists the transaction (`listed`), unsigned and
  // with nothing prepared.
  onAccount: (account: SpeedUpAccount) => boolean;
  // The payment pays a DFX sale (passkey-sale.ts): the review names no recipient.
  sale?: boolean;
  // Whether the newest account answer the page read still offers this speed-up (passkey-tx-detail.tsx, speedUpOffer):
  // the transaction is in it, no version of it is in a block, nothing cancels it, wallet-api says `speedUp.possible`,
  // and the page's last read of it succeeded (after a failed read the capability is unknown). A live event or a refresh
  // reads that answer again while the review is open. Once it no longer offers it, a review that has signed nothing ends
  // (onWithdrawn); a signed one (being sent, or Try again after a submit) stays, and the submit's outcome decides.
  offered?: boolean;
  // Whether the newest account answer still lists the transaction (the page shows it, passkey-tx-detail.tsx). Once it
  // does not (a parent that left the mempool and the answer, a payment no longer listed), the page says the transaction
  // is not found, and the review closes as on Keep, unless a speed-up is being sent or was signed (Try again).
  listed?: boolean;
}): JSX.Element {
  const glass = useContext(GlassDesignContext);
  const [step, setStep] = useState<Step>({ status: 'preparing' });
  const [entry, setEntry] = useState('');
  const [entryError, setEntryError] = useState(false);
  const [highFeeChecked, setHighFeeChecked] = useState(false);
  const [note, setNote] = useState<Note>();
  // An incoming payment's hint (SPEED_UP_INCOMING_HINT): shown from the first prepared child of this review on, and from
  // then on only while the newest account answer still offers the speed-up (`offered`).
  const [hintProven, setHintProven] = useState(false);
  // Set when the page said that the review's opening answer does not offer this speed-up (onAccount false): the review
  // then ends as on a withdrawn offer, also when `offered` still reads true (an older answer of the page in the same
  // render), so it never stays «preparing».
  const [withdrawnAtOpening, setWithdrawnAtOpening] = useState(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const heading = useRef<HTMLHeadingElement>(null);
  const highFeeId = useId();
  const separator = decimalSeparator(locale);
  const sendRef = useRef(send);
  sendRef.current = send;
  const onSentRef = useRef(onSent);
  onSentRef.current = onSent;
  const onRefusedRef = useRef(onRefused);
  onRefusedRef.current = onRefused;
  const onEndedRef = useRef(onEnded);
  onEndedRef.current = onEnded;
  const onWithdrawnRef = useRef(onWithdrawn);
  onWithdrawnRef.current = onWithdrawn;
  const onAccountRef = useRef(onAccount);
  onAccountRef.current = onAccount;
  // The newest switch, offer and connection. The switch and the offer are read after every await before a request
  // (mayAsk), by the handlers of Apply and of the confirmation, and in the confirmation's callback before the passkey
  // ceremony; the connection by the handlers of Apply and of the confirmation. Their buttons and Try again are disabled
  // offline.
  const switchRef = useRef(switchOn);
  switchRef.current = switchOn;
  const offeredRef = useRef(offered);
  offeredRef.current = offered;
  const onlineRef = useRef(online);
  onlineRef.current = online;
  const alive = useRef(true);
  // Whether the review may still ask wallet-api: mounted (not left, not closed by Keep), the switch on and the speed-up
  // still offered by the newest account answer.
  const mayAsk = () => alive.current && switchRef.current && offeredRef.current;
  // Set when the confirmation was declined on this device because the switch read off before the signature.
  const declinedOff = useRef(false);
  // Set when the confirmation was declined on this device because the newest answer no longer offers the speed-up.
  const declinedWithdrawn = useRef(false);
  // Set once a confirmed speed-up could no longer be sent and was prepared again: the next one that ends the same way
  // ends the review. A rate the customer applies starts anew.
  const preparedAgain = useRef(false);
  const context = useRef<Context | undefined>(undefined);
  // The shown preview, released when it is left, replaced or confirmed. A new prepare starts only from a shown review
  // or an answer, never while another one runs, so an answer is always that of the latest prepare.
  const preview = useRef<PreparedBitcoinSpeedUp | undefined>(undefined);
  // The last lowest rate wallet-api named (`min` of FeeRateTooLow), as the field would send it: a refusal at exactly that
  // rate says no lower rate helps (rateRefusal `atMin`).
  const namedMin = useRef<number | undefined>(undefined);

  // wallet-api's newest word on the bounds of a custom fee rate during this review: the `feeRateLimits` of the newest
  // prepare it answered, or the `min` and `max` of its newest FeeRateOutOfRange, whichever came last (a prepare without
  // limits keeps the earlier word). They come before the bounds of GET fees read when the review opened (the maximum is
  // a multiple of the live fast estimate and moves), in every step: the figures, the rate-only step after a refusal,
  // Apply's range check and the decisions at the highest rate.
  const limits = useRef<RateBounds | undefined>(undefined);

  // The rates the field accepts now (speedUpRateBounds), or undefined while wallet-api named none: then there is no
  // field. Asked only once the review's context is read.
  function fieldBounds(): RateBounds | undefined {
    return speedUpRateBounds(limits.current, (context.current as Context).fees);
  }

  function release(prepareId: string): Promise<void> {
    return sendRef.current.cancel(prepareId).catch(() => undefined);
  }

  async function releasePreview(): Promise<void> {
    const shown = preview.current;
    preview.current = undefined;
    if (shown) await release(shown.prepare.prepareId);
  }

  // A refusal: at `rate` (a prepare) one that depends on the rate keeps the review open with the rate field; a submit
  // that may be tried again offers Try again; every other one ends the review, and the page shows its sentence.
  function failed(error: unknown, rate?: number): void {
    const code = passkeyErrorCode(error);
    // FeeRateOutOfRange names wallet-api's bounds as of this request: the field takes them, so its hint, its range check
    // and the sentence "within the limits shown" follow them (one without a usable pair keeps the field as it is).
    const named = refusedRateBounds(error);
    if (named) limits.current = named;
    if (code !== undefined && SPEED_UP_STALE_CODES.includes(code)) onRefusedRef.current();
    // wallet-api's answer on a speed-up it had sent, at the submit or before the signature: nothing is asked again here.
    if (passkeyRefusedAfterSent(error)) {
      onRefusedRef.current();
      onEndedRef.current(SPEED_UP_REFUSED_AFTER_SENT);
      return;
    }
    // The lowest rate wallet-api named for a prepare (at `rate`: the review's own or the confirmation's), as the field
    // would send it: a later refusal at exactly that rate advises no lower rate (rateRefusal `atMin`).
    const min = lowestReplacementRate(error);
    if (rate !== undefined && min !== undefined) namedMin.current = sendableFeeRate(min);
    const failure = submitFailure(error);
    if (failure) {
      if (failure.code === 'submit-unknown' || failure.refusal?.retryable === true) {
        setStep({
          status: 'submit-failed',
          failure,
          message: failure.code === 'submit-unknown' ? SPEED_UP_MAY_BE_SENT : refusedText(error),
        });
      } else {
        onEndedRef.current(refusedText(error));
      }
      return;
    }
    // A refusal of a prepare while wallet-api named no bounds: no rate field can follow (none would know its limits), so
    // the review ends. A refusal of the rate asked ends with a sentence that asks for no other rate; every other one
    // with wallet-api's own sentence for the refusal, which names no bound of the app's.
    const bounds = rate !== undefined ? fieldBounds() : undefined;
    if (rate !== undefined && bounds === undefined) {
      if (code !== undefined && RATE_CODES.includes(code)) {
        onEndedRef.current(SPEED_UP_RATE_NOT_OFFERED, { rate: feeRateText(rate, separator) });
      } else {
        onEndedRef.current(speedUpErrorMessage(error));
      }
      return;
    }
    if (rate !== undefined && isWaitRefusal(error)) {
      // Asked to wait (by any prepare of the review, the confirmation's own included): wallet-api's sentence above the
      // rate field, which stays, so Apply asks again without reopening the review (as Try again of the send review). The
      // review asks nothing again by itself.
      setEntry(feeRateText(rate, separator));
      setNote({ text: speedUpErrorMessage(error) });
      setStep({ status: 'rate', rate });
      return;
    }
    if (rate !== undefined && bounds !== undefined) {
      // No rate the field accepts is enough: the review ends instead of asking for a rate it would refuse. A refusal
      // that names no lowest rate counts as 0 here.
      const max = bounds.max;
      const lowest = sendableFeeRate(min ?? 0);
      if (lowest > max) {
        onEndedRef.current(SPEED_UP_RATE_ABOVE_MAX, {
          requested: feeRateText(rate, separator),
          rate: feeRateText(lowest, separator),
          max: feeRateText(max, separator),
        });
        return;
      }
      // ParentFeeSufficient at the highest rate the field accepts: every rate up to it is refused the same way.
      if (code === 'ParentFeeSufficient' && rate >= max) {
        onEndedRef.current(SPEED_UP_RATE_PAID_AT_MAX, { max: feeRateText(max, separator) });
        return;
      }
      const refusal = rateRefusal(
        error,
        target.direction,
        feeRateText(rate, separator),
        sale,
        namedMin.current === rate,
      );
      if (refusal) {
        const asked = min === undefined ? rate : sendableFeeRate(min);
        setEntry(feeRateText(asked, separator));
        setNote(
          min === undefined
            ? refusal
            : { ...refusal, values: { requested: feeRateText(rate, separator), rate: feeRateText(asked, separator) } },
        );
        setStep({ status: 'rate', rate: asked });
        return;
      }
    }
    onEndedRef.current(speedUpErrorMessage(error));
  }

  // Prepares the speed-up at `rate` (one request, for one click) and shows it, with `shownNote` once it is shown. Every
  // refusal goes to `failed`: a FeeRateTooLow puts wallet-api's `min` into the rate field with its sentence, a refusal
  // that only asks to wait shows wallet-api's sentence above the kept field, and the customer applies again. Nothing is
  // asked once the review was left or closed (Keep), once the switch reads off or once the newest account answer no
  // longer offers the speed-up, also while the shown preview was being released; an answer that arrives after that is
  // released, not shown.
  // `ended`: the confirmed speed-up this one replaces; a different fee is named with the note.
  async function prepare(rate: number, shownNote?: Note, ended?: PreparedBitcoinSpeedUp): Promise<void> {
    const ctx = context.current as Context;
    setStep({ status: 'preparing' });
    setNote(undefined);
    await releasePreview();
    // Left, closed, switched off or no longer offered while the preview was released: no request (the effects below end
    // the review).
    if (!mayAsk()) return;
    try {
      const prepared = await sendRef.current.prepareSpeedUp(target, {
        feeRateSatPerVb: rate,
        addresses: ctx.addresses,
      });
      if (!mayAsk()) {
        // The page was left meanwhile, the switch reads off or the speed-up is no longer offered: the answer is
        // released, not shown.
        await release(prepared.prepare.prepareId);
        return;
      }
      preview.current = prepared;
      setHintProven(true);
      if (prepared.prepare.feeRateLimits) limits.current = prepared.prepare.feeRateLimits;
      setEntry(feeRateText(rate, separator));
      setHighFeeChecked(false);
      setNote(
        shownNote && ended && ended.prepare.fee !== prepared.prepare.fee
          ? {
              ...shownNote,
              next: [
                ...(shownNote.next ?? []),
                {
                  text: FEE_CHANGED_NOTE,
                  values: { from: formatBtc(ended.prepare.fee), to: formatBtc(prepared.prepare.fee) },
                },
              ],
            }
          : shownNote,
      );
      setStep({ status: 'review', prepared, rate });
    } catch (error) {
      if (!mayAsk()) return;
      failed(error, rate);
    }
  }

  useEffect(() => {
    alive.current = true;
    (async () => {
      const [account, fees, currency] = await Promise.all([
        sendRef.current.receiveAccount(),
        sendRef.current.fees(),
        FeatureFlags.walletFiatValues ? speedUpCurrency() : Promise.resolve(undefined),
      ]);
      if (!alive.current) return;
      context.current = {
        addresses: account.addresses.map((row) => row.address).slice(0, MAX_ADDRESSES),
        fees,
        currency,
      };
      // The opening answer is the newest one: the page applies its rule to it first. While it does not offer this
      // speed-up, nothing is prepared, and the review ends by itself (the effect of the offer below: onWithdrawn, with
      // the row's reason or SPEED_UP_NOT_OFFERED_NOW) or closes when the answer no longer lists the transaction.
      if (!onAccountRef.current(account)) {
        setWithdrawnAtOpening(true);
        return;
      }
      await prepare(sendableFeeRate(fees.rates.fast));
    })().catch((error: unknown) => {
      // A failed opening read (the account, the fees or the currency): nothing was prepared, and the review ends with
      // wallet-api's sentence for the failure (failed without a rate), fail-closed.
      if (alive.current) failed(error);
    });
    return () => {
      alive.current = false;
      // Leaving the page or closing the review releases the shown preview.
      void releasePreview();
    };
  }, [target.direction, target.txid]);

  useEffect(() => {
    heading.current?.focus();
  }, [step.status]);

  // The last config read turned the switch off (or failed) while nothing of this review is being sent: the review ends
  // with a true sentence, and the shown preview is released (a prepare on its way is released when it answers, prepare).
  // A speed-up being confirmed reads the switch once more in its confirmation callback, before the passkey ceremony or
  // the password prompt (confirm), and is declined there unsigned. A switch read off during that ceremony is not read
  // again before the signature: the app's step between the gate and the signature in @dfx.swiss/wallet 2.0.0-beta.10's
  // confirmSignSubmit (`beforeSign`, wallet-client.ts openSessionCheck) checks only that the session is still open, and
  // the package re-checks only the prepare itself (expiry, change); wallet-api then refuses the submit with
  // WalletFeatureDisabled while its switch is off, and the review ends with that refusal's sentence (failed). A signed
  // one (Try again of a submit without an outcome) is not affected.
  useEffect(() => {
    if (switchOn || step.status === 'sending' || step.status === 'submit-failed') return;
    void releasePreview();
    onEndedRef.current(SPEED_UP_SWITCHED_OFF);
  }, [switchOn, step.status]);

  // The newest account answer no longer lists the transaction (`listed`) while nothing of it is being sent: the review
  // closes as on Keep, releasing the shown preview (a prepare on its way is released when it answers, as the review is
  // gone), and the page says that the transaction is not found. A switch read off ends the review with its own sentence
  // first (the effect above).
  useEffect(() => {
    if (listed || !switchOn || step.status === 'sending' || step.status === 'submit-failed') return;
    void releasePreview();
    onCloseRef.current();
  }, [listed, switchOn, step.status]);

  // The newest account answer still lists the transaction but no longer offers this speed-up (`offered`: a version in a
  // block, a cancellation, `speedUp.possible` false, or a failed read: an unknown capability is not offered, REVIEW.md)
  // while nothing of this review is being sent: the review ends, the shown preview is released (a prepare on its way is
  // released when it answers, prepare), and the page says why. A speed-up being confirmed reads the offer once more in
  // its confirmation callback, before the passkey ceremony or the password prompt (confirm), and is declined there
  // unsigned. A signed one (being sent, or Try again after a submit) stays: the submit's outcome decides. A switch read
  // off or an answer without the transaction end or close the review first (the effects above). An opening answer the
  // page found not offering this speed-up (withdrawnAtOpening) ends the review the same way, whatever `offered` says.
  useEffect(() => {
    if (
      (offered && !withdrawnAtOpening) ||
      !switchOn ||
      !listed ||
      step.status === 'sending' ||
      step.status === 'submit-failed'
    )
      return;
    void releasePreview();
    onWithdrawnRef.current();
  }, [offered, withdrawnAtOpening, switchOn, listed, step.status]);

  function keep(): void {
    void releasePreview();
    onClose();
  }

  function apply(): void {
    // Apply asks wallet-api: never offline (its button is disabled then), never with the switch read off and never once
    // the newest answer no longer offers the speed-up.
    if (!onlineRef.current || !switchRef.current || !offeredRef.current) return;
    // Apply belongs to the rate field, which is shown only with bounds (RateField).
    const rate = applicableCustomFeeRate(entry, fieldBounds() as RateBounds, separator);
    if (rate === undefined) {
      setEntryError(true);
      return;
    }
    preparedAgain.current = false;
    void prepare(rate);
  }

  // A confirmed speed-up can no longer be sent and nothing was sent (`error`, sendEnded): the same speed-up is prepared
  // again and shown for a new confirmation. Once; when that one ends the same way, the review ends with the sentence.
  async function prepareAgain(ended: PreparedBitcoinSpeedUp, rate: number, error: unknown): Promise<void> {
    if (preparedAgain.current) {
      onEndedRef.current(SPEED_UP_EXPIRED);
      return;
    }
    preparedAgain.current = true;
    const why = endedNote(error);
    await prepare(rate, { text: SPEED_UP_PREPARED_AGAIN, ...(why ? { next: [{ text: why }] } : {}) }, ended);
  }

  async function confirm(shown: PreparedBitcoinSpeedUp, rate: number): Promise<void> {
    // The confirmation prepares and submits: never offline (its button is disabled then), never with the switch off and
    // never once the newest answer no longer offers the speed-up.
    if (!onlineRef.current || !switchRef.current || !offeredRef.current) return;
    // From the click to the end of the submit no lock wipes the key ring (passkey-guard.ts), as for a payment.
    const hold = holdWalletLock();
    const ctx = context.current as Context;
    setStep({ status: 'sending', prepared: shown, rate });
    setNote(undefined);
    let changed = false;
    declinedOff.current = false;
    declinedWithdrawn.current = false;
    try {
      // The shown preview needs no release here: the confirmation's prepare supersedes it at wallet-api, which ends a
      // prepared replacement or child of the same transaction first (endPreparedReplacements, endPreparedChildren). It
      // is released when the review ends, as on Keep or when the page is left.
      await sendRef.current.speedUp(
        target,
        (next) => {
          if (!alive.current) return false;
          // The switch read off since the click: declined here, before the passkey ceremony or the password prompt, so
          // nothing is signed or submitted. This is the last switch check on this device (see the effect above).
          if (!switchRef.current) {
            declinedOff.current = true;
            return false;
          }
          // The newest account answer no longer offers the speed-up since the click: declined here as well, before the
          // passkey ceremony or the password prompt, unsigned.
          if (!offeredRef.current) {
            declinedWithdrawn.current = true;
            return false;
          }
          if (sameSpeedUp(next, shown, ctx.currency)) return true;
          changed = true;
          return false;
        },
        { feeRateSatPerVb: rate, addresses: ctx.addresses, maxFee: shown.prepare.fee },
      );
      if (alive.current) onSentRef.current();
    } catch (error) {
      if (!alive.current) return;
      if (declinedOff.current) {
        // Declined on this device because the switch read off: released by the SDK, nothing signed.
        onEndedRef.current(SPEED_UP_SWITCHED_OFF);
        return;
      }
      if (declinedWithdrawn.current) {
        // Declined on this device because the speed-up is no longer offered: released by the SDK, nothing signed. The
        // shown preview is released when the review unmounts.
        onWithdrawnRef.current();
        return;
      }
      const code = passkeyErrorCode(error);
      if ((code === 'send-cancelled' && changed) || code === 'speed-up-mismatch' || code === 'prepare-changed') {
        // Declined on this device because the new prepare is not the shown one, or refused by the device's check (a fee
        // above the shown one, `maxFee`, a real mismatch, or a prepare that changed after its review); either way it is
        // released and nothing was signed. Prepare once more at the same rate, as part of this confirmation: what the
        // device accepts is shown with its new figures and signed only after the customer confirms them (with `maxFee`
        // the newly shown fee); a real mismatch is refused again and named. A refusal of it is shown as any refusal of a
        // prepare (failed).
        await prepare(rate, { text: SPEED_UP_CHANGED });
        return;
      }
      if (sendEnded(error)) {
        await prepareAgain(shown, rate, error);
        return;
      }
      // The app's check after the ceremony refused before the signature (@dfx.swiss/wallet 2.0.0-beta.10): the wallet was
      // locked or signed out. Nothing was signed and the package released it; the review ends with the speed-up's own
      // sentence, never the payment's, and offers no Try again (nothing signed is kept, a new click prepares a new one).
      if (code === 'sign-check-refused') {
        onEndedRef.current(SPEED_UP_SIGN_CHECK_REFUSED);
        return;
      }
      if (code === 'send-cancelled') {
        // The figures were the shown ones, so the decline came from the confirmation: an e-mail session's password
        // prompt closed without a password (passkey-confirm-request.ts, the e-mail gate of wallet-client.ts). Nothing was
        // signed and the speed-up is released; the review ends with the prompt's own sentence, as a declined passkey
        // ends it with the passkey's. The general text of `send-cancelled` says the payment was cancelled, which is
        // false here.
        onEndedRef.current(PASSKEY_CONFIRM_CANCELLED);
        return;
      }
      failed(error, rate);
    } finally {
      hold();
    }
  }

  async function retry(failure: SubmitFailure): Promise<void> {
    // Try again submits: never offline (its button is disabled then, `disabled={!online}`, from the same render that sets
    // `onlineRef`, so no click reaches here offline). The speed-up is signed already, so the switch does not stop it.
    const hold = holdWalletLock();
    setStep({ status: 'sending', prepared: failure.prepared, rate: failure.prepared.feeRate });
    try {
      // The same signed speed-up with its confirmation; a refused confirmation after a lost answer asks wallet-api for the
      // outcome first (retryKeptPayment, as Cancel payment).
      await retryKeptPayment(sendRef.current, failure);
      if (alive.current) onSentRef.current();
    } catch (error) {
      if (!alive.current) return;
      // wallet-api's final answer that the speed-up was never sent and no longer can be: it is prepared again.
      if (prepareEnded(error)) await prepareAgain(failure.prepared, failure.prepared.feeRate, error);
      else failed(error);
    } finally {
      hold();
    }
  }

  const button =
    'min-h-[44px] w-full rounded-lg px-4 font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-50';
  const shown = step.status === 'review' || step.status === 'sending' ? step : undefined;
  const outgoing = target.direction === 'outgoing';
  // The review of a sale's payment is the review of the sale (passkey-sale.ts).
  const title = !outgoing ? SPEED_UP_TITLE_INCOMING : sale ? SALE_SPEED_UP_REVIEW_TITLE : SPEED_UP_TITLE_OUTGOING;

  const content = (
    <>
      {note && (
        <p role="status" className="pt-3 text-dfxGray-800">
          {[note, ...(note.next ?? [])].map(({ text, values }) => t(text, values)).join(' ')}
        </p>
      )}
      {/* The owner's hint stands in the steps of the incoming review from its first prepared child on, while it is true:
          not while a speed-up is being sent and not after a submit that failed or whose outcome is unknown, when a
          child of this wallet may already spend those outputs. With the figures it stands below their text. */}
      {!outgoing && !shown && hintProven && offered && step.status !== 'submit-failed' && <IncomingHint t={t} spaced />}
      {step.status === 'preparing' && (
        <p role="status" className="py-3 text-dfxGray-700">
          {t(SPEED_UP_PREPARING)}
        </p>
      )}
      {step.status === 'submit-failed' && (
        <>
          <p role="alert" className="py-3 text-dfxRed-150">
            {t(step.message)}
          </p>
          {!online && <OfflineNote t={t} />}
          {/* The two choices of a decision: submit the same speed-up again, or keep the transaction as it is. Try again
              submits, so it is disabled offline. */}
          <div className={glass ? REVIEW_ACTIONS : 'grid gap-2'}>
            <button
              type="button"
              className={`${button} bg-dfxBlue-800 text-white`}
              disabled={!online}
              onClick={() => void retry(step.failure)}
            >
              {t(SPEED_UP_RETRY)}
            </button>
            <button type="button" className={`${button} border border-dfxGray-500`} onClick={keep}>
              {t(SPEED_UP_KEEP)}
            </button>
          </div>
        </>
      )}
      {step.status === 'rate' && (
        <>
          <RateField
            entry={entry}
            entryError={entryError}
            applied={false}
            sending={false}
            online={online}
            // The rate step follows only a refusal while wallet-api named bounds (failed), and they stay once named.
            bounds={fieldBounds() as RateBounds}
            separator={separator}
            button={button}
            t={t}
            onEntry={(value) => {
              setEntry(customFeeEntry(value));
              setEntryError(false);
            }}
            onApply={apply}
          />
          {!online && <OfflineNote t={t} />}
          <div className={glass ? REVIEW_ACTIONS : 'mt-4 grid gap-2'}>
            <button type="button" className={`${button} border border-dfxGray-500`} onClick={keep}>
              {t(SPEED_UP_KEEP)}
            </button>
          </div>
        </>
      )}
      {shown && (
        <SpeedUpFigures
          prepared={shown.prepared}
          sale={sale}
          rate={shown.rate}
          sending={step.status === 'sending'}
          offered={offered}
          online={online}
          entry={entry}
          entryError={entryError}
          highFeeChecked={highFeeChecked}
          highFeeId={highFeeId}
          context={context.current as Context}
          bounds={fieldBounds()}
          separator={separator}
          locale={locale}
          button={button}
          t={t}
          onEntry={(value) => {
            setEntry(customFeeEntry(value));
            setEntryError(false);
          }}
          onApply={apply}
          onHighFee={setHighFeeChecked}
          onConfirm={() => void confirm(shown.prepared, shown.rate)}
          onKeep={keep}
        />
      )}
    </>
  );

  if (glass) {
    return (
      <TxReviewPage
        id="passkey-speed-up-title"
        testId="passkey-speed-up"
        title={t(!outgoing ? SPEED_UP_PAGE_INCOMING : sale ? SPEED_UP_PAGE_SALE : SPEED_UP_PAGE_OUTGOING)}
        heading={heading}
        tx={shown ? reviewedTx(shown.prepared, tx, (context.current as Context).currency, sale, locale) : tx}
        onBack={step.status === 'sending' ? onLeave : keep}
      >
        {content}
      </TxReviewPage>
    );
  }
  return (
    <section
      className="mt-6 rounded-[16px] border border-dfxGray-500 p-4"
      aria-labelledby="passkey-speed-up-title"
      data-testid="passkey-speed-up"
    >
      <h2 id="passkey-speed-up-title" ref={heading} tabIndex={-1} className="text-[20px] font-bold focus:outline-none">
        {t(title)}
      </h2>
      {content}
    </section>
  );
}

// What the page of the review shows at its top once the speed-up is prepared: amount and recipient as the device checked
// them, with wallet-api's value of the amount. An incoming payment keeps what the transaction page knows of it.
function reviewedTx(
  prepared: PreparedBitcoinSpeedUp,
  known: ReviewedTx,
  currency: WalletCurrency | undefined,
  sale: boolean,
  locale: string,
): ReviewedTx {
  if (prepared.direction !== 'outgoing') return known;
  const fiat = speedUpFiat(prepared, currency);
  return {
    amount: formatBtc(prepared.amount.toString()),
    value: fiat && formatFiatValue(fiat.amount, currency as WalletCurrency, locale),
    stale: fiat?.stale,
    recipient: sale ? undefined : prepared.destination,
  };
}

function SpeedUpFigures({
  prepared,
  sale,
  rate,
  sending,
  offered,
  online,
  entry,
  entryError,
  highFeeChecked,
  highFeeId,
  context,
  bounds,
  separator,
  locale,
  button,
  t,
  onEntry,
  onApply,
  onHighFee,
  onConfirm,
  onKeep,
}: {
  prepared: PreparedBitcoinSpeedUp;
  sale: boolean;
  rate: number;
  sending: boolean;
  // Whether the newest account answer still offers the speed-up (the review's `offered`): the hint holds only then.
  // Once it does not, the review ends; Apply and the confirmation ask nothing (`apply`, `confirm`).
  offered: boolean;
  online: boolean;
  entry: string;
  entryError: boolean;
  highFeeChecked: boolean;
  highFeeId: string;
  context: Context;
  // The rates the field accepts (fieldBounds: wallet-api's newest word on them); undefined: no field.
  bounds: RateBounds | undefined;
  separator: string;
  locale: string;
  button: string;
  t: Translate;
  onEntry: (value: string) => void;
  onApply: () => void;
  onHighFee: (checked: boolean) => void;
  onConfirm: () => void;
  onKeep: () => void;
}): JSX.Element {
  const glass = useContext(GlassDesignContext);
  const p = prepared.prepare;
  const outgoing = prepared.direction === 'outgoing';
  const rateText = (value: number) => t('{{rate}} sat/vB', { rate: feeRateText(value, separator) });
  // wallet-api's values in the display currency, only while it sent some (switch walletFiatValues, which alone reads a
  // display currency) and they are the checked sats at one price (speedUpFiat): display only. Only the new total fee
  // and the amount carry a value; the additional fee and what stays have none of wallet-api's.
  const fiat = speedUpFiat(prepared, context.currency);
  const money = (value: string) => formatFiatValue(value, context.currency as WalletCurrency, locale);
  // Without a field the shown figures are those of the one rate prepared, so they may be confirmed.
  const applied = bounds === undefined || applicableCustomFeeRate(entry, bounds, separator) === rate;
  const highFee = highFeeReasons({ amount: p.amount, fee: p.fee }, rate, context.fees);
  const blocked = !online || !applied || (highFee.length > 0 && !highFeeChecked);
  // `address`: the value is an address that may break anywhere; an amount or a rate never breaks inside.
  // The rows of shownFigures, the same list the confirmation compares (sameSpeedUp).
  const figures = shownFigures(prepared, context.currency, sale);
  // On the review's own page amount and recipient stand at its top, and one line has both fee rates.
  const listed = glass
    ? figures.filter(({ label }) => ![SPEED_UP_CURRENT_RATE, SPEED_UP_RECIPIENT, SPEED_UP_AMOUNT].includes(label))
    : figures;
  const rows = listed.map((figure) => ({
    label: glass && figure.kind === 'rate' ? SPEED_UP_RATE : figure.label,
    value:
      figure.kind === 'rate'
        ? rateText(Number(figure.value))
        : figure.kind === 'btc'
          ? formatBtc(figure.value)
          : figure.value,
    extra:
      figure.fiat !== undefined
        ? money(figure.fiat)
        : glass && figure.kind === 'rate'
          ? t(SPEED_UP_PREVIOUS_RATE, { rate: feeRateText(p.currentFeeRate, separator) })
          : undefined,
    address: figure.kind === 'address',
  }));

  return (
    <>
      <p className="py-3 text-dfxGray-800">
        {t(
          !outgoing
            ? SPEED_UP_BODY_INCOMING
            : sale
              ? SALE_SPEED_UP_REVIEW_BODY
              : glass
                ? SPEED_UP_PAGE_BODY
                : SPEED_UP_BODY_OUTGOING,
        )}
      </p>
      {/* Not while the speed-up is being sent: from then on a child of this wallet may spend those outputs. Nor once the
          newest account answer no longer offers the speed-up (`offered`). */}
      {!outgoing && !sending && offered && <IncomingHint t={t} />}
      <dl className="overflow-hidden rounded-[16px] bg-dfxGray-300">
        {rows.map((row) => {
          // An address breaks anywhere next to its label.
          if (row.address) {
            return (
              <div
                key={row.label}
                className="flex min-h-[52px] items-center justify-between gap-3 border-b border-white px-4 py-3 last:border-b-0"
              >
                <dt className="text-dfxGray-800">{t(row.label)}</dt>
                <dd className="min-w-0 break-all text-right font-semibold">{row.value}</dd>
              </div>
            );
          }
          // A value whose price is not current (wallet-api's `stale`) carries the mark of the send review
          // (DFXswiss/app#2106) on a line of its own under the row's values, across the whole row, so the sentence wraps
          // in the row's width in every language.
          const stale = row.label !== SPEED_UP_RATE && row.extra !== undefined && fiat?.stale === true;
          return (
            <div
              key={row.label}
              className="flex min-h-[52px] flex-wrap items-center justify-between gap-x-3 border-b border-white px-4 py-3 last:border-b-0"
            >
              {/* An amount never shrinks below its own width and a label keeps at least 8rem: where both do not fit
                  in one line, the amount goes on a line of its own, at the right. */}
              <dt className="min-w-[8rem] flex-1 text-dfxGray-800">{t(row.label)}</dt>
              <dd className="ml-auto min-w-0 shrink-0 whitespace-nowrap text-right font-semibold">
                {row.value}
                {row.extra && <span className="block text-sm font-normal text-dfxGray-800">{row.extra}</span>}
              </dd>
              {stale ? (
                <dd
                  className="basis-full whitespace-normal text-right text-sm font-normal text-dfxGray-800"
                  data-testid="passkey-speed-up-fiat-stale"
                >
                  {t(PRICES_NOT_CURRENT)}
                </dd>
              ) : null}
            </div>
          );
        })}
      </dl>
      {fiat?.testValue && <p className="pt-1 text-sm text-dfxGray-800">{t(TEST_VALUE_HINT)}</p>}
      {bounds && (
        <RateField
          entry={entry}
          entryError={entryError}
          applied={applied}
          sending={sending}
          online={online}
          bounds={bounds}
          separator={separator}
          button={button}
          t={t}
          onEntry={onEntry}
          onApply={onApply}
        />
      )}
      {highFee.length > 0 && (
        <div className="mt-3 rounded-[12px] bg-dfxGray-300 px-3 py-2" data-testid="passkey-speed-up-high-fee">
          <strong className="block">{t(HIGH_FEE_TITLE)}</strong>
          {highFee.includes('share') && <p>{t(HIGH_FEE_SHARE_TEXT)}</p>}
          {highFee.includes('rate') && <p>{t(HIGH_FEE_RATE_TEXT)}</p>}
          <label htmlFor={highFeeId} className="mt-2 flex items-start gap-2">
            <input
              id={highFeeId}
              type="checkbox"
              checked={highFeeChecked}
              disabled={sending}
              onChange={(event) => onHighFee(event.target.checked)}
            />
            <span>{t(HIGH_FEE_CONFIRM)}</span>
          </label>
        </div>
      )}
      {!online && <OfflineNote t={t} />}
      {sending ? (
        <p role="status" className="py-3 text-dfxGray-700">
          {t(SPEED_UP_SENDING)}
        </p>
      ) : (
        <div className={glass ? REVIEW_ACTIONS : 'mt-4 grid gap-2'}>
          <button
            type="button"
            className={`${button} bg-dfxBlue-800 text-white`}
            disabled={blocked}
            onClick={onConfirm}
          >
            {t(SPEED_UP_CONFIRM)}
          </button>
          <button type="button" className={`${button} border border-dfxGray-500`} onClick={onKeep}>
            {t(SPEED_UP_KEEP)}
          </button>
        </div>
      )}
    </>
  );
}

// The hint on the incoming review (SPEED_UP_INCOMING_HINT): the amount does not have to be sped up to be used; the wallet
// can usually send it on while it is unconfirmed, and Send shows whether that is possible right now.
// `spaced`: away from the heading in the steps without figures; below the figures' text as it always stood.
function IncomingHint({ t, spaced = false }: { t: Translate; spaced?: boolean }): JSX.Element {
  return (
    <p
      className={`${spaced ? 'my-3' : 'mb-3'} rounded-[12px] bg-dfxGray-300 px-3 py-2`}
      data-testid="passkey-speed-up-hint"
    >
      {t(SPEED_UP_INCOMING_HINT)}
    </p>
  );
}

// The sentence of every step with a button that would ask wallet-api while the browser is offline (that button is
// disabled then).
function OfflineNote({ t }: { t: Translate }): JSX.Element {
  return (
    <p role="status" className="pt-3 text-dfxGray-800">
      {t(SPEED_UP_OFFLINE)}
    </p>
  );
}

// The rate field of the review: the rate, Apply (a new prepare; disabled while the speed-up is sent and offline; once
// the newest answer no longer offers the speed-up the review ends, and `apply` asks nothing), wallet-api's bounds, the
// refusal of a rate outside them and the hint while the typed rate is not the prepared one.
function RateField({
  entry,
  entryError,
  applied,
  sending,
  online,
  bounds,
  separator,
  button,
  t,
  onEntry,
  onApply,
}: {
  entry: string;
  entryError: boolean;
  applied: boolean;
  sending: boolean;
  online: boolean;
  bounds: RateBounds;
  separator: string;
  button: string;
  t: Translate;
  onEntry: (value: string) => void;
  onApply: () => void;
}): JSX.Element {
  const glass = useContext(GlassDesignContext);
  const field = (
    <div className="mt-3 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1">
      <label htmlFor="passkey-speed-up-rate" className="col-span-2 text-sm text-dfxGray-800">
        {t('Fee rate (sat/vB)')}
      </label>
      <input
        id="passkey-speed-up-rate"
        inputMode="decimal"
        className="min-h-[44px] rounded-lg border border-dfxGray-500 px-3"
        value={entry}
        disabled={sending}
        aria-invalid={entryError}
        onChange={(event) => onEntry(event.target.value)}
      />
      <button
        type="button"
        className={glass ? 'passkey-step-button' : `${button} w-auto border border-dfxGray-500`}
        disabled={sending || !online}
        onClick={onApply}
      >
        {t(SPEED_UP_APPLY)}
      </button>
      <p className="col-span-2 text-sm text-dfxGray-800">
        {t('{{min}} to {{max}} sat/vB', {
          min: feeRateText(bounds.min, separator),
          max: feeRateText(bounds.max, separator),
        })}
      </p>
      {entryError && (
        <p role="alert" className="col-span-2 text-sm text-dfxRed-150">
          {t(CUSTOM_FEE_RANGE_ERROR, {
            min: feeRateText(bounds.min, separator),
            max: feeRateText(bounds.max, separator),
          })}
        </p>
      )}
      {!entryError && !applied && <p className="col-span-2 text-sm text-dfxGray-800">{t(CUSTOM_APPLY_HINT)}</p>}
    </div>
  );
  if (!glass) return field;
  // Folded away; open while the rate in it is not the prepared one or was refused.
  return (
    <div className="passkey-row-card">
      <GlassDisclosure title={t('Adjust the fee')} open={!applied || entryError}>
        <div className="px-4 pb-4">{field}</div>
      </GlassDisclosure>
    </div>
  );
}
