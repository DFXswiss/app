import type { Sell } from '@dfx.swiss/react';
import { storageGetJson, storageRemove, storageSetJson } from './safe-storage';

// The payment of the passkey wallet for the sale of a link (/sell/info) that is or may be out, for this tab only
// (sessionStorage), so that a reload does not offer the deposit address and the payment button again. Without it nothing
// says so after a reload: the sale of a link is asked for by its parameters, every question for it can answer a new
// order, and no server knows which link a payment was made for.
// It holds no deposit address, no IBAN, no signature, no key, no signed transaction and no time: what the page shows of
// the order, the DFX login address of the wallet that paid, and the ids wallet-api and the DFX API answer the payment's
// state by. No clock ends it; only an answer or the customer's close does (sell-info.screen.tsx).
const OPEN_SALES_KEY = 'dfx.srv.openSales';

// The order as the completion and its close need it.
export type OpenSaleOrder = Pick<Sell, 'id' | 'uid' | 'routeId' | 'amount' | 'estimatedAmount'> & {
  asset: Pick<Sell['asset'], 'name' | 'blockchain'>;
  currency: Pick<Sell['currency'], 'name'>;
};

export interface OpenSale {
  order: OpenSaleOrder;
  // The DFX login address the wallet that paid is signed in with; only that wallet can ask wallet-api for the payment.
  wallet?: string;
  // wallet-api's id of the prepared payment and its transaction, where they are known.
  prepareId?: string;
  txid?: string;
  // The payment went out. Without it, it may have.
  sent?: boolean;
}

// The sale a link asks for, by the DFX account that is signed in: another sale, and the same link of another account,
// are not held up by this one.
export function openSaleKey(
  account: number | undefined,
  link: { [name in 'assetIn' | 'assetOut' | 'amountIn' | 'amountOut' | 'externalTransactionId']?: string },
): string {
  const { assetIn, assetOut, amountIn, amountOut, externalTransactionId } = link;
  return JSON.stringify([account, assetIn, assetOut, amountIn, amountOut, externalTransactionId]);
}

function openSales(): Record<string, OpenSale> {
  const stored = storageGetJson<Record<string, OpenSale> | null>('sessionStorage', OPEN_SALES_KEY);
  return stored && typeof stored === 'object' ? stored : {};
}

// A damaged note counts as none.
export function readOpenSale(key: string): OpenSale | undefined {
  const sale = openSales()[key] as Partial<OpenSale> | undefined;
  const order = sale?.order;
  return typeof order?.id === 'number' && order.asset && order.currency ? (sale as OpenSale) : undefined;
}

// Only the named fields of the order are kept, whatever else `sale.order` holds (its deposit address, its IBAN).
export function noteOpenSale(key: string, sale: OpenSale): void {
  const { id, uid, routeId, amount, estimatedAmount, asset, currency } = sale.order;
  const order: OpenSaleOrder = {
    id,
    uid,
    routeId,
    amount,
    estimatedAmount,
    asset: { name: asset.name, blockchain: asset.blockchain },
    currency: { name: currency.name },
  };
  storageSetJson('sessionStorage', OPEN_SALES_KEY, { ...openSales(), [key]: { ...sale, order } });
}

export function forgetOpenSale(key: string): void {
  const { [key]: ended, ...others } = openSales();
  if (ended === undefined) return;
  if (Object.keys(others).length) storageSetJson('sessionStorage', OPEN_SALES_KEY, others);
  else storageRemove('sessionStorage', OPEN_SALES_KEY);
}
