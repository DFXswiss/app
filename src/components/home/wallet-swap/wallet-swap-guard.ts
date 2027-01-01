import {
  dropKeptSwapPayment,
  getOpenPasskey,
  keepSwapPayment,
  keptSwapPayment,
  type OpenPasskey,
} from '../wallet/passkey-session';
import type { KeptSwap, SwapOrder, SwapPair } from './wallet-swap-types';

// The text of a payment whose answer was lost (PAYMENT_MAY_HAVE_BEEN_SENT of passkey-submit.ts, a text of
// `screens/home`). It stands here a second time so that the desk, which only asks whether a payment is held, does not
// load the payment code with this module; wallet-swap-bitcoin.test.ts holds the two together.
const PAYMENT_MAY_HAVE_BEEN_SENT = 'The payment may have been sent.';

// The one signed payment of a swap whose end the open wallet does not know yet, across a reload of the tab. The kept
// payment itself (its signed transaction) lives in tab memory only (passkey-session.ts) and is gone after a reload, but
// wallet-api may have queued it, and it refuses a second payment only while the first one is still queued, not once it
// is broadcast. So what names the payment stays in the tab's sessionStorage from directly before the signature until
// its end is known: wallet-api's ids of it (prepareId and txid, no key and nothing signed) and the order it pays. After
// a reload the payment is found again here, followed by those ids (bitcoinSwapStatus of wallet-swap-bitcoin.ts), and
// no second order is paid meanwhile.
const KEY = 'dfx.wallet.swap.payment';

interface StoredSwap {
  // wallet-api's account of the session that signed; another account of this tab does not see the payment.
  account: string;
  prepareId: string;
  txid: string;
  pair: SwapPair;
  order: SwapOrder;
}

const accountOf = (session: OpenPasskey): string => session.accountId ?? '';

function storage(): Storage | undefined {
  try {
    return window.sessionStorage;
  } catch {
    return undefined;
  }
}

function isAsset(value: unknown): boolean {
  const asset = value as SwapPair['source'] | null | undefined;
  return (
    typeof asset?.id === 'string' &&
    typeof asset.symbol === 'string' &&
    typeof asset.network === 'string' &&
    typeof asset.decimals === 'number' &&
    typeof asset.dfxAssetId === 'number'
  );
}

function read(session: OpenPasskey): StoredSwap | undefined {
  try {
    const stored = JSON.parse(storage()?.getItem(KEY) ?? 'null') as Partial<StoredSwap> | null;
    const complete =
      stored !== null &&
      typeof stored === 'object' &&
      stored.account === accountOf(session) &&
      typeof stored.prepareId === 'string' &&
      typeof stored.txid === 'string' &&
      isAsset(stored.pair?.source) &&
      isAsset(stored.pair?.target) &&
      typeof stored.order?.amount === 'number' &&
      typeof stored.order.estimatedAmount === 'number';
    return complete ? (stored as StoredSwap) : undefined;
  } catch {
    return undefined;
  }
}

// Directly before the signature: from here on the payment may reach wallet-api, whatever becomes of this tab.
export function guardSwapPayment(
  session: OpenPasskey,
  prepare: { prepareId: string; txid: string },
  pair: SwapPair,
  order: SwapOrder,
): void {
  const stored: StoredSwap = { account: accountOf(session), ...prepare, pair, order };
  try {
    storage()?.setItem(KEY, JSON.stringify(stored));
  } catch {
    // Without the storage the payment is guarded in tab memory alone, as before.
  }
}

// The end of the payment is known (sent, or wallet-api's word that it ended): it is kept nowhere any more.
export function releaseSwapPayment(session: OpenPasskey | undefined): void {
  dropKeptSwapPayment(session);
  if (!session) return;
  try {
    const kept = storage()?.getItem(KEY);
    if (kept == null) return;
    // The payment of another account of this tab stays; an entry nobody can read is removed.
    let account: unknown;
    try {
      account = (JSON.parse(kept) as { account?: unknown } | null)?.account;
    } catch {
      account = undefined;
    }
    if (typeof account === 'string' && account !== accountOf(session)) return;
    storage()?.removeItem(KEY);
  } catch {
    // Nothing to remove from.
  }
}

// The kept payment of the open wallet: the one in tab memory, else the one a reload left behind. That one has no signed
// transaction any more, so it is never submitted again: it is followed by its ids until wallet-api names its end.
export function heldSwapPayment(session: OpenPasskey | undefined = getOpenPasskey()): KeptSwap | undefined {
  if (!session) return undefined;
  const kept = keptSwapPayment(session) as KeptSwap | undefined;
  if (kept) return kept;
  const stored = read(session);
  if (!stored) return undefined;
  const restored: KeptSwap = {
    pair: stored.pair,
    order: stored.order,
    text: PAYMENT_MAY_HAVE_BEEN_SENT,
    failure: undefined,
    lost: true,
    follow: stored.txid,
    prepareId: stored.prepareId,
  };
  keepSwapPayment(session, restored);
  return restored;
}
