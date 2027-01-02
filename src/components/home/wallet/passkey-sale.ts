import type { WalletBitcoinCancellationState, WalletBitcoinOutgoing, WalletBitcoinSale } from '@dfx.swiss/core';

// A sale of the passkey wallet (owner's decision of 15 December 2026): a sale the customer started on the Sell page is a
// sale of BTC for fiat from the first second, in every state and on every screen (the history list, the transaction
// page, the merged history's detail, the offline view), never a payment to a third party. wallet-api knows it: the Sell
// page names the sale when it prepares the payment (`sale` of prepare), and wallet-api answers it on the payment's
// outgoing row and history row of the account answer (`sale`) and as a `sell` entry of the merged history, with the
// quoted proceeds marked `estimated` until DFX processed the sale (wallet-api README "Sales"). This module holds the
// words of a sale and reads `sale` from those answers; it computes nothing wallet-api did not answer.

export type PasskeySale = WalletBitcoinSale;

// What wallet-api answers about the payment of an EVM sale before it is confirmed: it can be paid as it is, the network's
// coin does not cover the network fee, or an earlier payment of the wallet is still open, so none can start.
export type EvmSaleCheck = 'payable' | 'feeCoinMissing' | 'open';
// The state of the payment of an EVM sale. `reverted`: it is in a block, but moved nothing.
export type EvmSaleStatus = WalletBitcoinOutgoing['status'] | 'reverted';

// A sale's payment of an EVM asset that failed before it was signed (passkey-evm-sale.ts): nothing was sent. `code` and
// the cause are those of the failure; `shown` is its sentence (screens/home) with the values of its placeholders, absent
// where the failure has none of its own. It stands here because the sale's payment (sell-shared.hook.ts) reads it
// without the code of the EVM payments.
export class EvmSaleFailure extends Error {
  readonly cause: unknown;

  constructor(
    cause: unknown,
    readonly code: string | undefined,
    readonly shown?: { text: string; values?: Record<string, string> },
  ) {
    super(cause instanceof Error ? cause.message : 'The payment of this sale failed before it was signed.');
    this.name = 'EvmSaleFailure';
    this.cause = cause;
  }
}

// The title of a sale's transaction page, in every state.
export const SALE_TITLE = 'Sale of Bitcoin';
// The title of a sale's row of the history, like «Bought» for a buy.
export const SALE_ROW_TITLE = 'Sold';
// The proceeds DFX quoted, shown as «about» until DFX fixed the rate.
export const SALE_PROCEEDS = 'Proceeds';
export const SALE_PROCEEDS_ABOUT = 'about {{amount}} {{currency}}';
export const SALE_PAYOUT_ACCOUNT = 'Payout account';
export const SALE_SOLD = 'Sold';

// wallet-api's status of a sale's payment, in the words of a sale (OUTGOING_TITLES of passkey-outgoing.tsx for every
// other payment).
export const SALE_OUTGOING_TITLES: Record<WalletBitcoinOutgoing['status'], string> = {
  queued: 'Sale is being sent to DFX',
  broadcast: 'Sale waits for confirmation',
  confirmed: 'Sale confirmed, DFX is processing it',
  rejected: 'Sale refused by the Bitcoin network',
  failed: 'Sale could not be sent',
  replaced: 'Sale cancelled',
};
export const SALE_CANCELLING = 'Sale is being cancelled…';
// A sale whose payment the network refused after the submit, on its confirmation, in the history and on its transaction
// page (sentNotFinal of passkey-submit.ts, outcomeOpen of passkey-outgoing.tsx).
export const SALE_NOT_FINAL = 'Sale sent, outcome open';

// The state of a sale on the transaction page while wallet-api's outbox does not decide it: its payment waits for a
// block, or is in one and DFX has not paid out yet (the merged history's detail then shows DFX's own state).
export const SALE_UNCONFIRMED = 'Sale waits for confirmation';
export const SALE_CONFIRMED = 'Sale confirmed, DFX is processing it';

// The pending states of a `sell` entry of the merged history, in the words of a sale.
export const SALE_STATES: Record<'pending' | 'processing', string> = {
  pending: 'Sale waits for confirmation',
  processing: 'Sale in progress',
};

// Cancel payment on a sale. Decision (owner's question of 15 December 2026): it stays offered on an unconfirmed sale,
// named as what it does. The customer started the sale and may stop it while DFX has not received the coins: the
// cancellation pays the BTC back to the wallet before the deposit to DFX confirms, and DFX then has nothing to process
// or pay out. wallet-api decides whether it is possible (`cancellable`), as for every payment.
export const SALE_CANCEL = 'Cancel sale';
export const SALE_CANCEL_HINT =
  'Until the sale is confirmed you can cancel it. Your wallet then takes the BTC back with a new transaction, and DFX pays nothing out.';
export const SALE_CANCEL_REVIEW_TITLE = 'Cancel this sale?';
export const SALE_CANCEL_REVIEW_BODY =
  'The wallet sends a new transaction with a higher network fee that pays the BTC back to your own wallet. Once it is confirmed, DFX does not receive the BTC and pays nothing out. If the sale is confirmed first, it is not cancelled.';
export const SALE_CANCEL_KEEP = 'Keep sale';
// The cancellation of a sale in the words of a sale (CANCELLATION_TEXTS of passkey-tx-detail.tsx and the refusals of
// passkey-cancel-payment.tsx for every other payment).
export const SALE_CANCELLATION_TEXTS: Record<WalletBitcoinCancellationState, string> = {
  pending: 'A cancellation of this sale is being sent. It waits for confirmation.',
  cancelled: 'This sale was cancelled. {{amount}} came back to your wallet.',
  confirmedFirst: 'This sale was confirmed before its cancellation. It was not cancelled.',
  failed: 'The Bitcoin network refused the cancellation. The sale is still waiting for confirmation.',
};
// The speed-up of a sale in the words of a sale (wallet-api's bitcoinSpeedUp; SPEED_UP_TEXTS of passkey-speed-up-state.ts,
// the review of passkey-speed-up.tsx and the cards of passkey-tx-breakdown.ts for every other payment). A faster version
// of a sale's payment carries the same sale (wallet-api README "Sales"), so it is the sale as well: the page keeps
// SALE_TITLE in every state, and once a version is in a block the sale is confirmed and DFX processes it. A sale has no
// child: only an incoming payment or a transfer to the wallet itself gets one.
export const SALE_SPEEDING_UP = 'Sale is being sped up…';
export const SALE_CONFIRMED_WITHOUT_SPEED_UP = 'Sale confirmed without the speed-up, DFX is processing it';
export const SALE_SPEED_UP_TEXTS: Record<'pending' | 'spedUp' | 'confirmedFirst' | 'failed' | 'notSent', string> = {
  pending: 'A faster version of this sale is being sent. It waits for confirmation.',
  spedUp: 'This sale was confirmed with the higher network fee. DFX is processing it.',
  confirmedFirst:
    'This sale was confirmed before its faster version. It was confirmed without the speed-up. DFX is processing it.',
  failed: 'The Bitcoin network refused the faster transaction. The sale is still waiting for confirmation.',
  notSent: 'The faster transaction could not be sent. The sale is still waiting for confirmation.',
};
// The speed-up's own sentence that names the payment, for a sale (SpeedUpSendsEverything, at a rate in the review, where
// a prepare refusal of this code always lands; wallet-api never puts this code on a row); every other sentence of the
// speed-up names the transaction, and the sentences shared with send and cancel stay as develop has them.
export const SALE_SPEED_UP_RATE_EVERYTHING =
  'At {{rate}} sat/vB this sale cannot be sped up: it sold everything, and the wallet has no further confirmed coins worth more than their own network fee at this rate.';
export const SALE_SPEED_UP_REVIEW_TITLE = 'Speed up this sale?';
export const SALE_SPEED_UP_REVIEW_BODY =
  'The wallet sends the payment of this sale to DFX again with a higher network fee, so that it is confirmed sooner. The amount sold stays the same. Only one of the two transactions can be confirmed.';
export const SALE_CANCEL_EXPIRED =
  'This cancellation can no longer be sent. Nothing was sent. Cancel sale prepares a new one.';
export const SALE_CANCEL_NOT_SENT = 'The cancellation was not sent. The sale is still waiting for confirmation.';
// The prepared cancellation of a sale changed after its review (`prepare-changed` of @dfx.swiss/wallet,
// DFXswiss/packages#405): nothing was signed.
export const SALE_CANCEL_CHANGED =
  'This cancellation no longer matches what you confirmed. Nothing was sent. Cancel sale prepares a new one.';

const CURRENCY = /^[A-Z]{3}$/;
const AMOUNT = /^(0|[1-9][0-9]{0,11})(\.[0-9]{1,2})?$/;
const PAYOUT_ACCOUNT = /^[A-Z]{2}…[A-Z0-9]{4}$/;

// The `sale` of an answer of wallet-api, or undefined for none and for anything that is no sale (an older wallet-api, a
// malformed answer): a row is shown as a sale only when wallet-api says so.
export function saleOf(row: unknown): PasskeySale | undefined {
  const sale = (row as { sale?: unknown } | null | undefined)?.sale as Partial<PasskeySale> | null | undefined;
  if (!sale || typeof sale !== 'object') return undefined;
  if (typeof sale.currency !== 'string' || typeof sale.amount !== 'string') return undefined;
  const payoutAccount = typeof sale.payoutAccount === 'string' ? sale.payoutAccount : null;
  return { currency: sale.currency, amount: sale.amount, payoutAccount };
}

// «≈ +10.53 EUR»: the quoted proceeds as the history list shows them beside the coins sold.
export function saleProceedsText(sale: Pick<PasskeySale, 'amount' | 'currency'>): string {
  return `≈ +${sale.amount} ${sale.currency}`;
}

// The payout account of a sale as wallet-api keeps it: the IBAN's country code, «…» and its last four letters or digits
// (`CH93 0076 2011 6238 5295 7` -> `CH…2957`); null for anything that is no IBAN. The full IBAN never leaves the device.
export function maskedPayoutAccount(iban: string | null | undefined): string | null {
  const compact = (iban ?? '').replace(/\s+/g, '').toUpperCase();
  return /^[A-Z]{2}[0-9]{2}[A-Z0-9]{4,30}$/.test(compact) ? `${compact.slice(0, 2)}…${compact.slice(-4)}` : null;
}

// The sale the Sell page names when the wallet pays it: the payout currency, the proceeds DFX quoted (rounded to cents)
// and the masked payout account. Undefined when the quote names no currency or no proceeds above zero: the payment is
// then made as before, and wallet-api refuses nothing for it (it would refuse an invalid sale with 400 SaleInvalid).
export function saleRequest(quote: {
  currency?: string;
  estimatedAmount?: number;
  iban?: string | null;
}): PasskeySale | undefined {
  const currency = quote.currency?.toUpperCase();
  const amount =
    typeof quote.estimatedAmount === 'number' && Number.isFinite(quote.estimatedAmount)
      ? quote.estimatedAmount.toFixed(2)
      : undefined;
  if (!currency || !CURRENCY.test(currency) || !amount || !AMOUNT.test(amount) || Number(amount) <= 0) {
    return undefined;
  }
  const payoutAccount = maskedPayoutAccount(quote.iban);
  return {
    currency,
    amount,
    payoutAccount: payoutAccount && PAYOUT_ACCOUNT.test(payoutAccount) ? payoutAccount : null,
  };
}
